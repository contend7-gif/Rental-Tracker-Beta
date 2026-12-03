import type { SnapshotLoan, SnapshotProperty } from './desktop-snapshot.ts';

function sumPropertyValues(properties: SnapshotProperty[], field: 'currentValue' | 'purchaseValue') {
  let total = 0;
  for (const property of properties) {
    const value = property[field];
    if (value === null || value <= 0) return null;
    total += value;
  }
  return total || null;
}

export function summarizeMortgages(properties: SnapshotProperty[], loans: SnapshotLoan[]) {
  const debt = loans.every(loan => loan.currentBalance !== null && loan.currentBalance >= 0)
    ? loans.reduce((sum, loan) => sum + (loan.currentBalance ?? 0), 0) : null;
  const value = sumPropertyValues(properties, 'currentValue');
  const purchaseValue = sumPropertyValues(properties, 'purchaseValue');
  const active = loans.filter(loan => loan.currentBalance !== 0);
  const scheduledPayment = active.every(loan => loan.scheduledPI !== null && loan.scheduledEscrow !== null && loan.scheduledMortgageInsurance !== null)
    ? active.reduce((sum, loan) => sum + (loan.scheduledPI ?? 0) + (loan.scheduledEscrow ?? 0) + (loan.scheduledMortgageInsurance ?? 0), 0) : null;
  const nextDue = active.map(loan => loan.nextPayment).filter(Boolean).sort()[0] || '';
  return {
    debt, value, purchaseValue, scheduledPayment, nextDue,
    equity: debt !== null && value !== null ? value - debt : null,
    loanToValue: debt !== null && value !== null ? 100 * debt / value : null,
    purchaseEquity: debt !== null && purchaseValue !== null ? purchaseValue - debt : null,
    purchaseLoanToValue: debt !== null && purchaseValue !== null ? 100 * debt / purchaseValue : null,
  };
}
