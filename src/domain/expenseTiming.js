import { toLocalIsoDate } from "../lib/localDate.ts";

export function ordinaryExpense(row) {
  return row.type === "Expense" && !row.capitalImprovement &&
    !(row.category === "Auto and travel" && Number(row.mileageMiles) > 0);
}

export function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export const isCard = row => /credit card/i.test(row.paymentMethod || "");
export function timingError(row, today = toLocalIsoDate()) {
  const timing = row.expenseTiming;
  if (!ordinaryExpense(row)) return "";
  if (/credit card repayment/i.test(row.paymentMethod || "")) return "Record a card repayment as a transfer.";
  if (!timing) return "";
  if (timing.scheduledDate && !validDay(timing.scheduledDate)) return "Check the scheduled payment date.";
  if (timing.state === "scheduled" && !timing.scheduledDate) return "Enter the scheduled payment date.";
  if (timing.state === "paid") {
    if (!validDay(timing.actualDate) || timing.actualDate > today) return "Enter a valid completed payment or card charge date through today.";
    if (["initiated", "failed"].includes(row.sourceConfirmation?.status)) return "Resolve the incomplete or failed confirmation before recording payment.";
  } else if (timing.actualDate) return "Clear the actual date or confirm payment.";
  return "";
}

// Legacy ledger dates are evidence of entry only. Never infer payment from
// bank acceptance, a due date, OCR, an attachment or tax sign-off.
export function expenseRecognition(row, today = toLocalIsoDate(), escrow = []) {
  if (!ordinaryExpense(row)) return { date: row.date, reason: "Separate accounting treatment" };
  const timing = row.expenseTiming;
  if (!timing) {
    if (["failed","initiated"].includes(row.sourceConfirmation?.status)) return { date: "", reason: "Check conflicting payment evidence" };
    const payout = ["Taxes","Insurance"].includes(row.category) && row.id && escrow.find(e => e.linkedTransactionId === row.id && e.category === row.category &&
      (!e.propertyId || e.propertyId === row.propertyId) && e.date === row.date &&
      Number(e.amount) > 0 && Math.abs(Number(e.amount) - Number(row.amount)) < 0.005);
    if (payout && validDay(payout.date) && payout.date <= today) return { date: payout.date, reason: "Linked escrow disbursement" };
    return { date: "", reason: "Payment date unknown - review original ledger date" };
  }
  const error = timingError(row, today);
  if (error) return { date: "", reason: error };
  if (timing.state === "paid") return { date: timing.actualDate, reason: isCard(row) ? "Merchant charge" : "Actual payment" };
  return { date: "", reason: ({ scheduled: "Scheduled only", unpaid: "Unpaid", processing: "Processing", failed: "Failed or reversed" })[timing.state] || "Payment date unknown" };
}

// Reporting copies only. Keep source identity for record links and service-based allocation.
export function cashRows(rows, today, escrow) {
  return rows.flatMap(row => {
    const { date } = expenseRecognition(row, today, escrow);
    if (!date) return [];
    return [date === row.date ? row : { ...row, date, ledgerSource: row }];
  });
}

export function ledgerTimingLabel(rows, { todayIso, escrowDisbursements, startDate, endDate, propertyFilter = "all", unitFilter = "all" }) {
  let pending = 0;
  for (const row of rows) {
    if (!ordinaryExpense(row) || row.status === "voided" || (startDate && row.date < startDate) || (endDate && row.date > endDate) ||
        (propertyFilter !== "all" && row.propertyId !== propertyFilter) || (unitFilter !== "all" && row.unit !== unitFilter)) continue;
    const recognition = expenseRecognition(row, todayIso, escrowDisbursements);
    if (!recognition.date && recognition.reason !== "Unpaid") pending++;
  }
  return "Ledger dates | " + pending + " payment " + (pending === 1 ? "date" : "dates") + " to review";
}

export function timingReview(rows, { yearFilter, propertyFilter = "all", todayIso, escrowDisbursements, effectiveTransactionDeductibleAmount }) {
  const year = String(yearFilter);
  const items = [];
  let ledger = 0, cash = 0;
  for (const row of rows) {
    if (!ordinaryExpense(row) || (propertyFilter !== "all" && row.propertyId !== propertyFilter)) continue;
    const { date, reason } = expenseRecognition(row, todayIso, escrowDisbursements);
    const billed = row.date?.startsWith(year);
    const paid = date?.startsWith(year);
    const statement = !date && row.reconciled && validDay(row.bankStatementEvidence?.date) ? row.bankStatementEvidence.date : "";
    if (!billed && !paid && !statement.startsWith(year) && !row.expenseTiming?.scheduledDate?.startsWith(year) &&
      !row.expenseTiming?.actualDate?.startsWith(year)) continue;
    const amount = Number(effectiveTransactionDeductibleAmount?.(row) ?? row.deductibleAmount ?? row.amount);
    if (billed) ledger += amount;
    if (paid) cash += amount;
    if (!date || billed !== paid) items.push({ id: row.id, label: row.description || row.category, bill: row.date,
      statement, scheduled: row.expenseTiming?.scheduledDate, date, reason, amount, pending: !date && reason !== "Unpaid" });
  }
  return { items, ledger, cash, pending: items.filter(item => item.pending).length };
}
