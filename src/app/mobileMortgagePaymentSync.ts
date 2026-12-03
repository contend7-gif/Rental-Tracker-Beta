import { mortgagePaymentStatus, mortgagePaymentTotal, parseMortgagePayment } from '../../companion/lib/mortgage-payment.ts';
import { createLoanPayment, deductibleMortgageInterest } from '../domain/accounting.ts';
import type { Lease, Loan, LoanPayment, Property, Unit, UsePeriod } from '../models.ts';

export function buildMobileMortgagePayment(input: unknown, { loans, loanPayments, properties, usePeriods, leases, units, today }: {
  loans: Loan[]; loanPayments: LoanPayment[]; properties: Property[]; usePeriods: UsePeriod[];
  leases: Lease[]; units: Unit[]; today: string;
}) {
  const entry = parseMortgagePayment(input);
  if (!entry || entry.paymentDate > today) return null;
  const loan = loans.find(item => item.id === entry.loanId);
  if (!loan || !properties.some(property => property.id === entry.propertyId && !property.archivedAt)) return null;
  const history = loanPayments.filter(item => item.loanId === loan.id);
  if (loanPayments.some(item => item.id === entry.id)) return null;
  const latestPaymentDate = history.reduce((latest, item) => item.paymentDate > latest ? item.paymentDate : latest, '');
  if (mortgagePaymentStatus(entry, { ...loan, latestPaymentDate, lastMobilePaymentId: '' }) !== 'pending') return null;

  const interest = entry.interest / 100;
  const payment = createLoanPayment({
    loan, paymentDate: entry.paymentDate, interest, principal: entry.principal / 100,
    escrow: entry.escrow / 100, mortgageInsurance: entry.mortgageInsurance / 100, extraPrincipal: entry.extraPrincipal / 100,
    deductibleInterest: deductibleMortgageInterest({ interest, propertyId: loan.propertyId, date: entry.paymentDate, usePeriods, leases, units }),
  });
  return { ...payment, id: entry.id, totalPayment: mortgagePaymentTotal(entry) / 100 };
}
