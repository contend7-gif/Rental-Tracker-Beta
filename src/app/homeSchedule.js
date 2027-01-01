import { cashRows, ordinaryExpense, validDay } from "../domain/expenseTiming.js";
import { buildTaxSummary } from "../features/tax/taxSummary.js";
import { buildYearEndChecklist } from "../features/tax/yearEndChecklist.js";
import { readinessCounts } from "../features/tax/taxPresentation.js";

export function enteredNet(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  return String(value).trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Only Home consumes this comparison. Keep the reporting arguments and source records intact.
export function homeSchedule(args, paid, packet) {
  const { transactions = [], todayIso, escrowDisbursements, yearFilter, taxReadinessSummary } = args;
  const pending = paid.timing.pending;
  const assumed = [];
  if (pending) {
    const pendingIds = new Set(paid.timing.items.filter(item => item.pending).map(item => item.id));
    for (const tx of transactions) {
      if (!pendingIds.has(tx.id) || !ordinaryExpense(tx) || !validDay(tx.date) || !tx.date.startsWith(String(yearFilter))) continue;
      if (tx.expenseTiming && (tx.expenseTiming.state !== "unknown" || tx.expenseTiming.actualDate)) continue;
      if (["initiated","failed"].includes(tx.sourceConfirmation?.status) || /credit card repayment/i.test(tx.paymentMethod || "")) continue;
      const key = { Taxes: "taxes", Insurance: "insurance" }[tx.category];
      if (key && paid.details[key].some(row => row.propertyId === tx.propertyId &&
          (row.sourceType === "loan_review" || row.supportSubtype === "escrow_payout"))) continue;
      assumed.push(tx);
      pendingIds.delete(tx.id);
    }
  }
  const planning = assumed.length ? buildTaxSummary({ ...args, expenseBasis: "ledger",
    transactions: [...cashRows(transactions, todayIso, escrowDisbursements), ...assumed] }) : paid;
  const checks = buildYearEndChecklist({ taxReportingSummary: paid, taxReadinessSummary, todayIso, yearFilter });
  const readiness = readinessCounts({ taxReportingSummary: paid, taxReadinessSummary, taxPacketSummary: packet });
  const provisional = Object.values(paid.details).flat().some(row => row.sourceType === "escrow_estimate");
  const reviewed = paid.status === "reviewed" && taxReadinessSummary?.status === "ready" &&
    readiness.packageStatus === "Ready" && !pending && !provisional && !checks.uniqueCount;
  return { planning, assumed: assumed.length, pending, reviewed, provisional, filed: enteredNet(args.filedAmounts?.scheduleENet) };
}
