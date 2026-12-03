import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMobileMortgagePayment } from './mobileMortgagePaymentSync.ts';
import { buildMobileCompanionSnapshot } from './mobileCompanionSnapshot.ts';
import { createLoanActions } from '../store/loanStore.ts';
import { mortgagePaymentStatus } from '../../companion/lib/mortgage-payment.ts';
import type { Lease, Loan, LoanPayment, Property } from '../models.ts';

const property = { id: 'duplex', name: 'Duplex', currentValue: 259000 } as Property;
const primary = { id: 'primary', propertyId: property.id, currentBalance: 240000 } as Loan;
const loan = {
  id: 'second', propertyId: property.id, currentBalance: 12000, originatedOn: '2025-12-30', nextPayment: '2026-12-01',
  interestYTD: 0, principalYTD: 0, escrowYTD: 0, scheduledPI: 147,
} as Loan;
const entry = {
  id: 'lp-mobile-40000000-0000-4000-8000-000000000001', loanId: loan.id, propertyId: property.id,
  dueDate: loan.nextPayment, paymentDate: '2026-12-02',
  principal: 9700, interest: 5000, escrow: 0, mortgageInsurance: 0, extraPrincipal: 5300,
};

test('logs a posted payment against the selected lien once and acknowledges it in the next snapshot', () => {
  let loans = [primary, loan], loanPayments: LoanPayment[] = [];
  const date = '2026-12-02';
  const actions = createLoanActions({
    getLoans: () => loans, getLoanPayments: () => loanPayments,
    setLoans: update => { loans = typeof update === 'function' ? update(loans) : update; },
    setLoanPayments: update => { loanPayments = typeof update === 'function' ? update(loanPayments) : update; },
    appendActivityLog: () => {},
  });
  const leases = [{ propertyId: property.id, unit: 'Rental', status: 'Active', startDate: '2026-10-02', endDate: '2027-01-02' }] as Lease[];
  const context = () => ({ loans, loanPayments, properties: [property], leases, units: [], usePeriods: [], today: date });
  const payment = buildMobileMortgagePayment(entry, context());
  assert.ok(payment);
  assert.equal(payment.totalPayment, 200);
  actions.saveLoanPayment(payment);
  assert.equal(loans[0].currentBalance, 240000);
  assert.equal(loans[1].currentBalance, 11850);
  assert.equal(buildMobileMortgagePayment(entry, context()), null);
  const snapshot = buildMobileCompanionSnapshot({ ...context(), asOfDate: date, workOrders: [], transactions: [] });
  assert.equal(mortgagePaymentStatus(entry, snapshot.loans[1]), 'synced');
  assert.equal(snapshot.properties[0].currentValue, 259000);
});

test('keeps stale, duplicate, future and oversized principal entries out of loan history', () => {
  const context = { loans: [loan], loanPayments: [], properties: [property], leases: [], units: [], usePeriods: [], today: '2026-12-02' };
  assert.equal(buildMobileMortgagePayment({ ...entry, dueDate: '2026-11-01' }, context), null);
  assert.equal(buildMobileMortgagePayment({ ...entry, paymentDate: '2026-12-03' }, context), null);
  assert.equal(buildMobileMortgagePayment({ ...entry, principal: 1_200_001 }, context), null);
  assert.equal(buildMobileMortgagePayment(entry, { ...context, loanPayments: [{ loanId: loan.id, paymentDate: entry.paymentDate }] as LoanPayment[] }), null);
});
