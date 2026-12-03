import { normalizeDesktopSnapshot } from '../../companion/lib/desktop-snapshot.ts';
import type { Property, Unit, Lease, Transaction, Loan, LoanPayment, WorkOrder } from '../models.ts';
import { toLocalIsoDate } from '../lib/localDate.ts';
import { buildPlanningDebtPayoffAnalysis } from '../domain/planning/financing.ts';
import { estimatePropertyValueAtDate, getPropertyPurchaseValueSupport, PROPERTY_PURCHASE_VALUATION_SOURCE } from '../features/properties/propertyOperations.js';
export function buildMobileCompanionSnapshot({ properties, units, leases, transactions, loans, loanPayments, workOrders, annualValueGrowthPct = 0, generatedAt = new Date().toISOString(), asOfDate = toLocalIsoDate(new Date(generatedAt)) }: {
  properties: Property[]; units: Unit[]; leases: Lease[]; transactions: Transaction[]; loans: Loan[]; loanPayments: LoanPayment[]; workOrders: WorkOrder[]; annualValueGrowthPct?: number; generatedAt?: string; asOfDate?: string;
}) {
  const activeProperties = properties.filter(p => !p.archivedAt);
  const propertyIds = new Set(activeProperties.map(p => p.id));
  const recordedTransactions = transactions.filter(t => t.status !== 'voided' && propertyIds.has(t.propertyId));
  return normalizeDesktopSnapshot({
    version: 1, generatedAt, asOfDate, turnoverSync: true, mortgagePaymentSync: true, mortgageValuationComparison: true,
    properties: activeProperties.map(p => {
      const valuations = p.propertyValuations || [];
      const purchase = getPropertyPurchaseValueSupport(p);
      const eligible = valuations.filter(item => Number.isFinite(item.value) && item.value > 0 && item.date && item.date <= asOfDate)
        .sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      const valuation = eligible.find(item => item.source !== PROPERTY_PURCHASE_VALUATION_SOURCE);
      const manual = Number(p.currentValue);
      // The desktop current-value field can still carry a copied closing or future valuation.
      const manualIsCurrent = Number.isFinite(manual) && manual > 0 && manual !== purchase.value
        && manual !== Number(p.purchasePrice) && !valuations.some(item => item.date > asOfDate && item.value === manual);
      const closing = eligible.find(item => item.source === PROPERTY_PURCHASE_VALUATION_SOURCE);
      const basis = valuation ?? (manualIsCurrent
        ? { value: manual, date: p.purchasedOn, source: 'Desktop current value' }
        : closing ?? { value: Number(p.purchasePrice || 0), date: p.purchasedOn, source: 'Purchase price basis' });
      const basisDate = basis.date || asOfDate;
      const estimatedValue = estimatePropertyValueAtDate(basis.value, annualValueGrowthPct, basisDate, asOfDate);
      return {
        id: p.id, name: p.name, address: p.address, purchaseValue: purchase.value || null,
        currentValue: estimatedValue > 0 ? estimatedValue : null,
        valuationDate: estimatedValue > 0 ? basis.date : '',
        valuationSource: estimatedValue > 0
          ? (annualValueGrowthPct && basisDate < asOfDate ? `${basis.source || 'Recorded value'} � ${annualValueGrowthPct}%/yr planning growth` : basis.source)
          : '',
      };
    }),
    units: units.map(u => ({ id: u.id, propertyId: u.propertyId, name: u.name, status: u.status })),
    leases: leases.filter(l => l.status !== 'Ended' || Boolean(l.turnover) || Boolean(l.actualEndDate || l.endDate) && (l.actualEndDate || l.endDate) >= new Date(new Date(`${asOfDate}T00:00:00Z`).getTime() - 90 * 86400000).toISOString().slice(0,10)).map(l => ({ id: l.id, propertyId: l.propertyId, unit: l.unit, tenantName: l.tenantName, startDate: l.startDate, endDate: l.actualEndDate || l.endDate, monthlyRent: l.monthlyRent, status: l.status, billingCadence: l.billingCadence || 'monthly', turnover: l.turnover || null })),
    transactions: [...recordedTransactions].sort((a,b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id))).slice(0,200).map(t => ({ id: t.id, propertyId: t.propertyId, unit: t.unit, date: t.date, type: t.type, category: t.category, description: t.description, vendor: t.vendor, amount: t.amount, reconciled: t.reconciled === true })),
    transactionCount: recordedTransactions.length,
    loans: loans.map(l => {
      const history = loanPayments.filter(p => String(p.loanId) === String(l.id)).sort((a,b) => b.paymentDate.localeCompare(a.paymentDate));
      const last = history.find(p => p.paymentDate <= asOfDate);
      const lastMobile = history.find(p => p.id?.startsWith('lp-mobile-'));
      const hasPayoffInputs = [l.currentBalance,l.rate,l.scheduledPI,l.defaultExtraPrincipal].every(value => value !== undefined && value !== null && Number.isFinite(Number(value))) && l.currentBalance > 0 && l.rate >= 0 && l.scheduledPI + l.defaultExtraPrincipal > l.currentBalance * l.rate / 1200;
      const payoff = hasPayoffInputs ? buildPlanningDebtPayoffAnalysis({ today: asOfDate, loans: [l] }) : null;
      return { id: l.id, propertyId: l.propertyId, lender: l.lender, loanType: l.loanType, currentBalance: l.currentBalance, rate: l.rate, scheduledPI: l.scheduledPI, scheduledEscrow: l.scheduledEscrow, scheduledMortgageInsurance: l.scheduledMortgageInsurance, defaultExtraPrincipal: l.defaultExtraPrincipal, nextPayment: l.nextPayment, lastPaymentDate: last?.paymentDate, lastPaymentAmount: last?.totalPayment, projectedPayoffDate: payoff && payoff.currentMonthsToPayoff < 720 ? payoff.projectedPayoffDate : '', originatedOn: l.originatedOn, latestPaymentDate: history[0]?.paymentDate, lastMobilePaymentId: lastMobile?.id };
    }),
    workOrders: workOrders.filter(w => !['Completed','Closed','Canceled'].includes(w.status)).map(w => ({ id: w.id, propertyId: w.propertyId, unit: w.unit, title: w.title, priority: w.priority, status: w.status, reportedOn: w.reportedOn, dueDate: w.dueDate })),
  });
}
