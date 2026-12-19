import { loanIdsMatch } from "./loans.ts";

// Deposits, PMI and similar-looking ledger expenses do not prove a payout.
export function escrowEvidence(loan, year, category, { escrowDisbursements = [], transactions = [] }) {
  const entries = escrowDisbursements.filter(entry =>
    loanIdsMatch(entry.loanId, loan.id) && (!entry.propertyId || entry.propertyId === loan.propertyId) &&
    entry.category === category && entry.date?.startsWith(`${year}-`) && Number(entry.amount) > 0);
  const posted = entries.filter(entry => entry.linkedTransactionId && transactions.some(tx =>
    tx.id === entry.linkedTransactionId && tx.propertyId === loan.propertyId &&
    tx.date?.startsWith(`${year}-`) && tx.type === "Expense" && !tx.capitalImprovement &&
    tx.category === category && Math.abs(Number(tx.amount) - Number(entry.amount)) < 0.005));
  return { transactionIds: posted.map(entry => entry.linkedTransactionId), recorded: entries.length > 0, posted: posted.length > 0, unresolved: entries.length !== posted.length };
}
