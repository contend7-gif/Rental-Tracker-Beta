import type { RecurringTemplate, Transaction } from "../models.ts";
import { expenseRecognition } from "./expenseTiming.js";
import { isValidIsoDate } from "./isoDate.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHLY_MIN_DAYS = 20;
const MONTHLY_MAX_DAYS = 45;
const DEFAULT_GRACE_DAYS = 7;
const WATCHED_CATEGORIES = new Set([
  "Utilities",
  "Insurance",
  "Management fees",
  "Cleaning and maintenance",
]);

export type RecurringExpenseCheck = {
  patternKey: string;
  reviewDate: string;
  expectedDate: string;
  lastRecordedDate: string;
  propertyId: string;
  unit: string;
  vendor: string;
  category: string;
  occurrenceCount: number;
  futureBills?: { id: string; date: string; amount: number; payment: string }[];
  supportingRecords?: { id: string; date: string; amount: number }[];
  phase?: "upcoming" | "review";
  estimatedAmount?: number;
  estimatedLow?: number;
  estimatedHigh?: number;
};

function normalize(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function diffDays(startIso: string, endIso: string) {
  const start = new Date(`${startIso}T00:00:00.000Z`);
  const end = new Date(`${endIso}T00:00:00.000Z`);
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

function addDays(dateIso: string, days: number) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(dateIso: string, monthOffset: number) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  const day = date.getUTCDate();
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthOffset, 1));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next.toISOString().slice(0, 10);
}

function stablePatternKey(signature: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < signature.length; index += 1) {
    hash ^= signature.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `repeat-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function likelyCoveredByTemplate(transactions: Transaction[], templates: RecurringTemplate[]) {
  const activeTemplates = templates.filter((template) => template.active && template.type === "Expense");
  const linkedIds = new Set(transactions.map((transaction) => transaction.recurringTemplateId).filter(Boolean));
  if (activeTemplates.some((template) => linkedIds.has(template.id))) return true;

  const sample = transactions.at(-1);
  if (!sample) return false;
  const vendor = normalize(sample.vendor);
  const description = normalize(sample.description);
  return activeTemplates.some((template) => {
    if (template.propertyId !== sample.propertyId || template.unit !== sample.unit || template.category !== sample.category) return false;
    const templateDescription = normalize(template.description);
    if (vendor.length >= 4 && templateDescription.includes(vendor)) return true;
    return description.length >= 6 && templateDescription.length >= 6
      && (templateDescription.includes(description) || description.includes(templateDescription));
  });
}

export function futureBillEvidence(rows: Transaction[], expected: string, today: string, windowDays = 7) {
  return rows.filter(tx => tx.status === "active" && tx.type === "Expense" && !tx.capitalImprovement &&
    tx.amount > 0 && isValidIsoDate(tx.date) && tx.date > today && Math.abs(diffDays(expected, tx.date)) <= windowDays)
    .map(tx => {
      const result = expenseRecognition(tx, today);
      const payment = result.date ? "Paid " + result.date : tx.expenseTiming?.state === "scheduled"
        ? "Scheduled " + tx.expenseTiming.scheduledDate + ", payment unconfirmed"
        : tx.expenseTiming?.state === "unpaid" ? "Unpaid" : "Payment unconfirmed";
      return { id: tx.id, date: tx.date, amount: tx.amount, payment };
    });
}

export function buildRecurringExpenseChecks(args: {
  transactions?: Transaction[];
  recurringTemplates?: RecurringTemplate[];
  acknowledgements?: Record<string, string>;
  todayIso: string;
  graceDays?: number;
  lookAheadDays?: number;
}): RecurringExpenseCheck[] {
  if (!isValidIsoDate(args.todayIso)) return [];
  const graceDays = Math.max(0, Math.min(30, Math.round(Number(args.graceDays ?? DEFAULT_GRACE_DAYS))));
  const groups = new Map<string, Transaction[]>();

  (args.transactions || []).forEach((transaction) => {
    const vendor = normalize(transaction.vendor);
    if (
      transaction.status !== "active"
      || transaction.type !== "Expense"
      || !WATCHED_CATEGORIES.has(transaction.category)
      || !vendor
      || !isValidIsoDate(transaction.date)
      || transaction.date > args.todayIso
      || transaction.capitalImprovement
      || !Number.isFinite(transaction.amount) || transaction.amount <= 0
    ) return;
    const signature = [transaction.propertyId, transaction.unit, transaction.category, vendor].join("|");
    const group = groups.get(signature) || [];
    group.push(transaction);
    groups.set(signature, group);
  });

  const checks: RecurringExpenseCheck[] = [];
  groups.forEach((transactions, signature) => {
    const dates = [...new Set(transactions.map((transaction) => transaction.date))].sort();
    if (dates.length < 3) return;
    const recentDates = dates.slice(-5);
    const intervals = recentDates.slice(1).map((date, index) => diffDays(recentDates[index], date));
    if (intervals.some((days) => days < MONTHLY_MIN_DAYS || days > MONTHLY_MAX_DAYS)) return;
    if (likelyCoveredByTemplate(transactions, args.recurringTemplates || [])) return;

    const sortedTransactions = [...transactions].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const sample = sortedTransactions[sortedTransactions.length - 1];
    const patternKey = stablePatternKey(signature);
    const lastRecordedDate = dates[dates.length - 1];
    // An inferred pattern is no longer reliable after two unrecorded cycles.
    // Keep old expenses from becoming permanent overdue alerts.
    if (args.todayIso > addDays(addMonths(lastRecordedDate, 2), graceDays)) return;
    let monthOffset = 1;
    let expectedDate = addMonths(lastRecordedDate, monthOffset);
    const acknowledgedThrough = args.acknowledgements?.[patternKey];
    if (isValidIsoDate(acknowledgedThrough)) {
      while (expectedDate <= acknowledgedThrough) {
        monthOffset += 1;
        expectedDate = addMonths(lastRecordedDate, monthOffset);
      }
    }
    const overdueReviewDate = addDays(expectedDate, graceDays);
    const upcoming = overdueReviewDate > args.todayIso;
    const lookAheadDays = Math.max(0, Math.min(365, Number(args.lookAheadDays || 0)));
    if (upcoming && (!lookAheadDays || expectedDate > addDays(args.todayIso, lookAheadDays))) return;
    const reviewDate = upcoming ? expectedDate : overdueReviewDate;

    // A shared bill can be reassigned to a specific unit without becoming unpaid.
    // Require matching value and contiguous service coverage; never merge separate
    // unit histories or rewrite the recorded allocation.
    const lastTransaction = transactions.find((transaction) => transaction.date === lastRecordedDate);
    if (sample.unit === "Shared" && lastTransaction
      && isValidIsoDate(lastTransaction.servicePeriodEnd)
      && (args.transactions || []).some((candidate) => (
        candidate.status === "active" && candidate.type === "Expense"
        && candidate.propertyId === sample.propertyId && candidate.category === sample.category
        && candidate.unit !== "Shared" && Boolean(candidate.unit)
        && normalize(candidate.vendor) === normalize(sample.vendor)
        && isValidIsoDate(candidate.date) && candidate.date <= args.todayIso
        && Math.abs(diffDays(expectedDate, candidate.date)) <= DEFAULT_GRACE_DAYS
        && Math.abs(candidate.amount - lastTransaction.amount) < 0.01
        && isValidIsoDate(candidate.servicePeriodStart) && isValidIsoDate(candidate.servicePeriodEnd)
        && candidate.servicePeriodStart === addDays(lastTransaction.servicePeriodEnd!, 1)
        && candidate.servicePeriodEnd >= expectedDate
      ))) return;

    const amounts = recentDates.map(date => transactions.filter(transaction => transaction.date === date)
      .reduce((sum, transaction) => sum + transaction.amount, 0));
    const estimatedAmount = amounts.reduce((sum, value) => sum + value, 0) / amounts.length;
    const futureBills = futureBillEvidence((args.transactions || []).filter(tx =>
      tx.propertyId === sample.propertyId && tx.unit === sample.unit && tx.category === sample.category &&
      normalize(tx.vendor) === normalize(sample.vendor)), expectedDate, args.todayIso);
    checks.push({
      ...(futureBills.length ? { futureBills } : {}),
      patternKey,
      reviewDate,
      expectedDate,
      lastRecordedDate,
      propertyId: sample.propertyId,
      unit: sample.unit,
      vendor: sample.vendor.trim(),
      category: sample.category,
      occurrenceCount: dates.length,
      phase: upcoming ? "upcoming" : "review",
      estimatedAmount: Math.round(estimatedAmount * 100) / 100,
      estimatedLow: Math.round(Math.min(...amounts) * 100) / 100,
      estimatedHigh: Math.round(Math.max(...amounts) * 100) / 100,
      supportingRecords: sortedTransactions.filter((transaction) => recentDates.includes(transaction.date))
        .slice(-5).map(({ id, date, amount }) => ({ id, date, amount })),
    });
  });

  return checks.sort((left, right) => left.reviewDate.localeCompare(right.reviewDate) || left.vendor.localeCompare(right.vendor));
}
