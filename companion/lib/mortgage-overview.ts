import type { SnapshotLoan, SnapshotProperty } from './desktop-snapshot.ts';

export function summarizeMortgages(properties: SnapshotProperty[], loans: SnapshotLoan[]) {
  const debt = loans.every(loan => loan.currentBalance !== null && loan.currentBalance >= 0)
    ? loans.reduce((sum, loan) => sum + (loan.currentBalance ?? 0), 0) : null;
  const value = properties.length && properties.every(property => property.currentValue !== null && property.currentValue > 0)
    ? properties.reduce((sum, property) => sum + (property.currentValue ?? 0), 0) : null;
  const active = loans.filter(loan => loan.currentBalance !== 0);
  const scheduledPayment = active.every(loan => loan.scheduledPI !== null && loan.scheduledEscrow !== null && loan.scheduledMortgageInsurance !== null)
    ? active.reduce((sum, loan) => sum + (loan.scheduledPI ?? 0) + (loan.scheduledEscrow ?? 0) + (loan.scheduledMortgageInsurance ?? 0), 0) : null;
  const nextDue = active.map(loan => loan.nextPayment).filter(Boolean).sort()[0] || '';
  return {
    debt, value, scheduledPayment, nextDue,
    equity: debt !== null && value !== null ? value - debt : null,
    loanToValue: debt !== null && value !== null ? 100 * debt / value : null,
  };
}
