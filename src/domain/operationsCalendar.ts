import type {
  DocumentItem,
  Lease,
  Loan,
  RecurringTemplate,
  WorkOrder,
  Transaction,
} from "../models.ts";
import type { LeaseAutomationReminder } from "./leaseAutomation.ts";
import { futureBillEvidence } from "./recurringExpenseChecks.ts";
import type { RecurringExpenseCheck } from "./recurringExpenseChecks.ts";
import { recurringBillCycles } from "./recurringBillMatches.ts";
import { buildUtilityBillComparisons, type UtilityBillComparison } from "./utilityBillComparisons.ts";
import { normalizeLeaseAgreementType } from "./leaseTerms.js";
import { isValidIsoDate } from "./isoDate.ts";
import type { OperationsFollowUpRecord } from "../store/appSettings.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

function futureBillNote(bills: RecurringExpenseCheck["futureBills"]) {
  if (!bills?.length) return "";
  return bills.map(bill => "Future bill recorded " + bill.date + " ($" + bill.amount.toFixed(2) + "). " + bill.payment + ".").join(" ") +
    " This reminder uses entries dated through today. Check the recorded bill before adding another.";
}

export type OperationsCalendarSource =
  | "rent"
  | "lease"
  | "maintenance"
  | "document"
  | "recurring"
  | "smart_check"
  | "planning"
  | "loan"
  | "backup";

export type OperationsCalendarItem = {
  id: string;
  source: OperationsCalendarSource;
  sourceRecordId: string;
  date: string;
  title: string;
  detail: string;
  propertyId: string;
  unit?: string;
  priority?: string;
  searchText?: string;
  expectedDate?: string;
  role?: "action" | "milestone";
  eventKind?: "lease_start" | "lease_review" | "lease_end" | "lease_move_out";
  originalDate?: string;
  followUpStatus?: OperationsFollowUpRecord["status"];
  recurringStatus?: "recorded" | "expected" | "needs_review";
  matchCandidateIds?: string[];
  utilityComparison?: UtilityBillComparison;
  snoozeReturned?: boolean;
  evidence?: { reason: string; records: { id: string; date: string; amount: number }[] };
};

export type PlanningCalendarAction = {
  id: string;
  title: string;
  status?: string;
  priority?: string;
  dueDate?: string;
  notes?: string;
  propertyId?: string;
  unit?: string;
};

export type OperationsCalendarBucket = "attention" | "next7" | "next30" | "later";

function diffDays(startIso: string, endIso: string) {
  const start = new Date(`${startIso}T00:00:00.000Z`);
  const end = new Date(`${endIso}T00:00:00.000Z`);
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

function shiftIsoDate(date: string, offsetDays: number) {
  if (!isValidIsoDate(date)) return "";
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays);
  return shifted.toISOString().slice(0, 10);
}

export function operationsFollowUpRecord(
  item: OperationsCalendarItem,
  status: OperationsFollowUpRecord["status"],
  todayIso: string,
  snoozeDays = 7,
): OperationsFollowUpRecord {
  return {
    status,
    originalDate: item.originalDate || item.date,
    ...(status === "snoozed" ? { snoozedUntil: shiftIsoDate(todayIso, Math.max(1, Math.round(snoozeDays))) } : {}),
    updatedAt: new Date().toISOString(),
  };
}

export function applyOperationsFollowUps(
  items: OperationsCalendarItem[],
  records: Record<string, OperationsFollowUpRecord> = {},
  options: { showHandled?: boolean; todayIso?: string } = {},
) {
  return sortItems(items.flatMap((item) => {
    if (item.recurringStatus === "recorded") return options.showHandled ? [{ ...item, followUpStatus: "done" as const }] : [];
    const record = records[item.id];
    if (!record) return [item];
    if ((record.status === "done" || record.status === "intentional") && !options.showHandled) return [];
    if (record.status === "snoozed" && isValidIsoDate(record.snoozedUntil)) {
      const returned = isValidIsoDate(options.todayIso) && record.snoozedUntil <= options.todayIso!;
      return [{ ...item, originalDate: record.originalDate || item.date, date: record.snoozedUntil,
        followUpStatus: returned ? "open" as const : record.status, snoozeReturned: returned }];
    }
    return [{ ...item, originalDate: record.originalDate || item.date, followUpStatus: record.status }];
  }));
}

function leaseReviewLeadDays(lease: Lease, configuredDays: number) {
  if (!isValidIsoDate(lease.startDate) || !isValidIsoDate(lease.endDate)) return 0;
  const termDays = diffDays(lease.startDate, lease.endDate);
  if (termDays <= 1 || configuredDays <= 0) return 0;
  return Math.min(configuredDays, Math.max(1, Math.floor(termDays / 3)));
}

function sourcePriority(source: OperationsCalendarSource) {
  if (source === "rent") return 0;
  if (source === "maintenance") return 1;
  if (source === "lease") return 2;
  if (source === "document") return 3;
  if (source === "loan") return 4;
  if (source === "smart_check") return 5;
  if (source === "recurring") return 6;
  return 7;
}

function sortItems(items: OperationsCalendarItem[]) {
  return items.sort((left, right) => {
    const dateDiff = left.date.localeCompare(right.date);
    if (dateDiff !== 0) return dateDiff;
    const sourceDiff = sourcePriority(left.source) - sourcePriority(right.source);
    if (sourceDiff !== 0) return sourceDiff;
    return left.title.localeCompare(right.title);
  });
}

export function buildOperationsCalendarItems(args: {
  leaseAutomationReminders?: LeaseAutomationReminder[];
  leases?: Lease[];
  workOrders?: WorkOrder[];
  documents?: DocumentItem[];
  recurringTemplates?: RecurringTemplate[];
  transactions?: Transaction[];
  todayIso?: string;
  recurringExpenseChecks?: RecurringExpenseCheck[];
  planningActionItems?: PlanningCalendarAction[];
  loans?: Loan[];
  leaseReviewDaysBefore?: number;
  backup?: { lastRecoverableBackupAt?: string; intervalDays?: number; todayIso?: string };
}): OperationsCalendarItem[] {
  const items: OperationsCalendarItem[] = [];

  for (const comparison of buildUtilityBillComparisons({ today: args.todayIso || "", transactions: args.transactions || [] })) {
    if (!comparison.flagged) continue;
    items.push({
      id: comparison.id, source: "smart_check", sourceRecordId: comparison.records[0].id,
      date: comparison.date, title: `Review utility amount: ${comparison.vendor}`,
      detail: `${comparison.month}${comparison.currentMonth ? " to date" : ""}: expected $${comparison.expected!.toFixed(2)}; recorded $${comparison.actual.toFixed(2)}; $${comparison.difference!.toFixed(2)} above estimate.`,
      propertyId: comparison.propertyId, unit: comparison.unit, searchText: comparison.vendor,
      priority: "normal", utilityComparison: comparison,
      evidence: { reason: `${comparison.basis} Only earlier months inform this estimate. Review when the total exceeds the planning range, is at least 25% above the estimate and differs by at least $25. This is a spending check, not an unpaid bill.`, records: comparison.supportingRecords },
    });
  }

  (args.leaseAutomationReminders || []).forEach((reminder) => {
    if (!isValidIsoDate(reminder.dueDate)) return;
    items.push({
      id: `rent:${reminder.id}`,
      source: "rent",
      sourceRecordId: reminder.leaseId,
      date: reminder.dueDate,
      title: reminder.title,
      detail: reminder.message,
      propertyId: reminder.propertyId,
      unit: reminder.unit,
      priority: reminder.kind === "late" ? "urgent" : reminder.kind === "due_today" ? "high" : "normal",
    });
  });

  const configuredLeaseReviewDays = Math.max(0, Math.min(180, Math.round(Number(args.leaseReviewDaysBefore ?? 60))));
  (args.leases || []).forEach((lease) => {
    if (!lease?.id) return;
    const tenantLabel = lease.tenantName || lease.unit || "Tenant";
    const unitLabel = lease.unit || "Shared";
    if (isValidIsoDate(lease.startDate)) {
      items.push({
        id: `lease-start:${lease.id}:${lease.startDate}`,
        source: "lease",
        sourceRecordId: lease.id,
        date: lease.startDate,
        title: `Lease starts: ${tenantLabel}`,
        detail: `${unitLabel} occupancy begins.`,
        propertyId: lease.propertyId,
        unit: lease.unit,
        priority: "normal",
        role: "milestone",
        eventKind: "lease_start",
      });
    }

    if (isValidIsoDate(lease.actualEndDate)) {
      items.push({
        id: `lease-move-out:${lease.id}:${lease.actualEndDate}`,
        source: "lease",
        sourceRecordId: lease.id,
        date: lease.actualEndDate,
        title: `Move-out recorded: ${tenantLabel}`,
        detail: `${unitLabel} actual move-out date.`,
        propertyId: lease.propertyId,
        unit: lease.unit,
        priority: "normal",
        role: "milestone",
        eventKind: "lease_move_out",
      });
      return;
    }

    const agreementType = normalizeLeaseAgreementType(lease);
    if (agreementType === "month_to_month" || !isValidIsoDate(lease.endDate)) return;
    if (lease.status === "Ended") {
      items.push({
        id: `lease-ended:${lease.id}:${lease.endDate}`,
        source: "lease",
        sourceRecordId: lease.id,
        date: lease.endDate,
        title: `Lease ended: ${tenantLabel}`,
        detail: `${unitLabel} recorded term end.`,
        propertyId: lease.propertyId,
        unit: lease.unit,
        priority: "normal",
        role: "milestone",
        eventKind: "lease_end",
      });
      return;
    }

    const reviewLeadDays = leaseReviewLeadDays(lease, configuredLeaseReviewDays);
    const reviewDate = reviewLeadDays > 0 ? shiftIsoDate(lease.endDate, -reviewLeadDays) : "";
    if (isValidIsoDate(reviewDate) && reviewDate > lease.startDate) {
      items.push({
        id: `lease-review:${lease.id}:${reviewDate}`,
        source: "lease",
        sourceRecordId: lease.id,
        date: reviewDate,
        title: agreementType === "fixed_then_month_to_month" ? `Review lease transition: ${tenantLabel}` : `Review renewal or move-out: ${tenantLabel}`,
        detail: agreementType === "fixed_then_month_to_month"
          ? `${unitLabel} fixed term ends in ${reviewLeadDays} days. Confirm the renewal or month-to-month plan.`
          : `${unitLabel} term ends in ${reviewLeadDays} days. Confirm renewal, notice, or turnover plans; this is a planning reminder, not a legal deadline.`,
        propertyId: lease.propertyId,
        unit: lease.unit,
        priority: lease.status === "Pending Renewal" ? "high" : "normal",
        role: "action",
        eventKind: "lease_review",
      });
    }
    items.push({
      id: `lease-end:${lease.id}:${lease.endDate}`,
      source: "lease",
      sourceRecordId: lease.id,
      date: lease.endDate,
      title: agreementType === "fixed_then_month_to_month" ? `Fixed term ends: ${tenantLabel}` : `Lease term ends: ${tenantLabel}`,
      detail: agreementType === "fixed_then_month_to_month"
        ? `${unitLabel} reaches its scheduled transition to month-to-month.`
        : `${unitLabel} lease reaches its scheduled end date.`,
      propertyId: lease.propertyId,
      unit: lease.unit,
      priority: lease.status === "Pending Renewal" ? "high" : "normal",
      role: "action",
      eventKind: "lease_end",
    });
  });

  const inactiveWorkOrderStatuses = new Set(["Completed", "Closed", "Canceled"]);
  (args.workOrders || []).forEach((workOrder) => {
    if (!workOrder?.id || inactiveWorkOrderStatuses.has(workOrder.status) || !isValidIsoDate(workOrder.dueDate)) return;
    items.push({
      id: `maintenance:${workOrder.id}:${workOrder.dueDate}`,
      source: "maintenance",
      sourceRecordId: workOrder.id,
      date: workOrder.dueDate,
      title: workOrder.title,
      detail: `${workOrder.status} maintenance | ${workOrder.priority} priority`,
      propertyId: workOrder.propertyId,
      unit: workOrder.unit,
      priority: workOrder.priority.toLowerCase(),
    });
  });

  (args.documents || []).forEach((document) => {
    if (!document?.id || !isValidIsoDate(document.expiresOn)) return;
    items.push({
      id: `document:${document.id}:${document.expiresOn}`,
      source: "document",
      sourceRecordId: document.id,
      date: document.expiresOn,
      title: `Renew or replace: ${document.name}`,
      detail: "Tracked document expiration date.",
      propertyId: document.propertyId,
      unit: document.unit,
      priority: "normal",
    });
  });

  (args.recurringTemplates || []).forEach((template) => {
    if (!template?.id || !template.active || !isValidIsoDate(template.nextDueDate)) return;
    const cycles = args.todayIso ? recurringBillCycles(template, args.transactions || [], args.todayIso) : [];
    const visibleCycles = cycles.length ? [...cycles.filter(cycle => cycle.status === "recorded").slice(-1), ...cycles.filter(cycle => cycle.status !== "recorded")] : [{ date: template.nextDueDate }];
    visibleCycles.forEach(cycle => {
    const matched = "status" in cycle ? cycle : null;
    const future = template.type === "Expense" && args.todayIso && matched?.status !== "recorded"
      ? futureBillEvidence((args.transactions || []).filter(tx => tx.propertyId === template.propertyId &&
          tx.unit === template.unit && tx.category === template.category && (tx.recurringTemplateId === template.id ||
          (!tx.recurringTemplateId && template.description && tx.description?.trim().toLowerCase() === template.description.trim().toLowerCase()))),
        cycle.date, args.todayIso, template.frequency === "Weekly" ? 2 : 7) : [];
    items.push({
      id: `recurring:${template.id}:${cycle.date}`,
      source: "recurring",
      sourceRecordId: template.id,
      date: cycle.date,
      title: template.description,
      detail: futureBillNote(future) || `${template.frequency} recurring ${template.type.toLowerCase()} | ${template.category}${matched ? matched.status === "recorded" ? " | Existing entry recorded" : matched.status === "expected" ? " | Next expected cycle" : " | Check existing entries before posting" : ""}`,
      recurringStatus: matched?.status,
      matchCandidateIds: matched?.records.filter(tx => !tx.recurringTemplateId).map(tx => tx.id),
      evidence: matched ? { reason: futureBillNote(future) || matched.reason, records: [...future, ...matched.records].map(tx => ({ id: tx.id, date: tx.date, amount: tx.amount })) } : undefined,
      propertyId: template.propertyId,
      unit: template.unit,
      priority: matched?.status === "expected" || matched?.status === "recorded" ? "normal" : template.reviewRequired ? "high" : "normal",
    });
    });
  });

  (args.recurringExpenseChecks || []).forEach((check) => {
    if (!check?.patternKey || !isValidIsoDate(check.reviewDate) || !isValidIsoDate(check.expectedDate)) return;
    const upcoming = check.phase === "upcoming";
    const amountDetail = Number.isFinite(check.estimatedAmount)
      ? ` Recent bills average $${check.estimatedAmount!.toFixed(2)} (recorded range $${check.estimatedLow!.toFixed(2)}–$${check.estimatedHigh!.toFixed(2)}).` : "";
    items.push({
      id: `smart-check:${check.patternKey}:${check.expectedDate}`,
      source: "smart_check",
      sourceRecordId: check.patternKey,
      date: check.reviewDate,
      expectedDate: check.expectedDate,
      title: `${upcoming ? "Expected monthly expense" : "Review monthly expense"}: ${check.vendor}`,
      detail: futureBillNote(check.futureBills) || (upcoming ? `Next bill estimated around ${check.expectedDate}; confirm the actual bill and due date.`
        : `No matching entry found around ${check.expectedDate}. Review the records before deciding whether anything is missing.`) + amountDetail,
      evidence: {
        reason: futureBillNote(check.futureBills) || `${check.occurrenceCount} recorded dates show a monthly pattern in ${check.category}. Last recorded ${check.lastRecordedDate}; estimated next date ${check.expectedDate}. Review starts ${check.reviewDate}. This estimate does not establish an unpaid bill.`,
        records: [...(check.futureBills || []), ...(check.supportingRecords || [])],
      },
      propertyId: check.propertyId,
      unit: check.unit,
      priority: upcoming ? "normal" : "high",
      searchText: check.vendor,
    });
  });

  (args.planningActionItems || []).forEach((action) => {
    if (!action?.id || action.status === "done" || !isValidIsoDate(action.dueDate)) return;
    items.push({
      id: `planning:${action.id}:${action.dueDate}`,
      source: "planning",
      sourceRecordId: action.id,
      date: action.dueDate,
      title: action.title,
      detail: action.notes || "Open Planning action item.",
      propertyId: action.propertyId || "",
      unit: action.unit,
      priority: action.priority || "normal",
    });
  });

  (args.loans || []).forEach((loan) => {
    if (!loan?.id || !isValidIsoDate(loan.nextPayment)) return;
    items.push({
      id: `loan:${loan.id}:${loan.nextPayment}`,
      source: "loan",
      sourceRecordId: loan.id,
      date: loan.nextPayment,
      title: `${loan.lender} payment`,
      detail: `${loan.loanType} next payment date.`,
      propertyId: loan.propertyId,
      priority: "normal",
    });
  });

  const backupToday = String(args.backup?.todayIso || "").slice(0, 10);
  const lastRecoverableDate = String(args.backup?.lastRecoverableBackupAt || "").slice(0, 10);
  const backupIntervalDays = Math.max(1, Math.min(30, Math.round(Number(args.backup?.intervalDays || 3))));
  const backupDueDate = isValidIsoDate(lastRecoverableDate) ? shiftIsoDate(lastRecoverableDate, backupIntervalDays) : backupToday;
  if (isValidIsoDate(backupDueDate)) {
    items.push({
      id: `backup:recoverable:${backupDueDate}`,
      source: "backup",
      sourceRecordId: "backup-health",
      date: backupDueDate,
      title: lastRecoverableDate ? "Verify next restore point" : "Create verified restore point",
      detail: lastRecoverableDate
        ? `The current recovery schedule calls for a verified restore point every ${backupIntervalDays} day${backupIntervalDays === 1 ? "" : "s"}.`
        : "No managed restore point has been confirmed recoverable yet.",
      propertyId: "",
      priority: "high",
      role: "action",
    });
  }

  return sortItems(items);
}

export function selectOperationsCalendarItems(
  items: OperationsCalendarItem[],
  args: {
    todayIso: string;
    horizonDays?: number;
    propertyFilter?: string;
    unitFilter?: string;
    sourceFilter?: OperationsCalendarSource | "all";
  },
) {
  const horizonDays = Math.max(7, Math.min(365, Number(args.horizonDays || 90)));
  return items.filter((item) => {
    if (!isValidIsoDate(item.date) || !isValidIsoDate(args.todayIso)) return false;
    if (args.propertyFilter && args.propertyFilter !== "all" && item.propertyId !== args.propertyFilter) return false;
    if (args.unitFilter && args.unitFilter !== "all" && item.unit && item.unit !== args.unitFilter) return false;
    if (args.sourceFilter && args.sourceFilter !== "all" && item.source !== args.sourceFilter) return false;
    if (item.role === "milestone" && item.date < args.todayIso) return false;
    return diffDays(args.todayIso, item.date) <= horizonDays;
  });
}

export function bucketOperationsCalendarItems(items: OperationsCalendarItem[], todayIso: string) {
  const buckets: Record<OperationsCalendarBucket, OperationsCalendarItem[]> = {
    attention: [],
    next7: [],
    next30: [],
    later: [],
  };
  items.forEach((item) => {
    // Showing review history must not turn completed follow-ups back into alerts.
    if (item.recurringStatus === "recorded" || item.followUpStatus === "done" || item.followUpStatus === "intentional") return;
    const days = diffDays(todayIso, item.date);
    if (days <= 0) buckets.attention.push(item);
    else if (days <= 7) buckets.next7.push(item);
    else if (days <= 30) buckets.next30.push(item);
    else buckets.later.push(item);
  });
  return buckets;
}
