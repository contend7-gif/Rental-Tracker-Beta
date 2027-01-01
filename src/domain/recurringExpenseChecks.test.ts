import assert from "node:assert/strict";
import test from "node:test";

import type { Transaction } from "../models.ts";
import { buildRecurringExpenseChecks } from "./recurringExpenseChecks.ts";
import { buildOperationsCalendarItems } from "./operationsCalendar.ts";

function expense(id: string, date: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    date,
    propertyId: "p1",
    unit: "Shared",
    type: "Expense",
    category: "Utilities",
    description: "Electric service",
    amount: 100,
    ownerUsePct: 0,
    rentalUsePct: 100,
    deductibleAmount: 100,
    paidFrom: "Checking",
    paymentMethod: "ACH",
    reimbursable: false,
    reimbursed: false,
    capitalImprovement: false,
    vendor: "Example Energy",
    receiptName: "",
    notes: "",
    taxChecked: false,
    status: "active",
    ...overrides,
  };
}

test("calendar can show upcoming variable bills with evidence without posting a payment or declaring it unpaid", () => {
  const transactions = [expense("a", "2026-05-05", { amount: 60 }), expense("b", "2026-06-05", { amount: 90 }), expense("c", "2026-07-05", { amount: 150 })];
  const original = structuredClone(transactions);
  const checks = buildRecurringExpenseChecks({ transactions, todayIso: "2026-07-20", lookAheadDays: 30 });
  assert.equal(checks.length, 1);
  assert.equal(checks[0].phase, "upcoming");
  assert.equal(checks[0].reviewDate, "2026-08-05");
  assert.equal(checks[0].estimatedAmount, 100);
  const item = buildOperationsCalendarItems({ recurringExpenseChecks: checks })[0];
  assert.match(item.title, /Expected monthly expense/);
  assert.match(item.detail, /confirm the actual bill/);
  assert.match(item.detail, /60.00.*150.00/);
  assert.equal(item.priority, "normal");
  assert.deepEqual(transactions, original);
  assert.equal(buildRecurringExpenseChecks({ transactions, todayIso: "2026-07-20", lookAheadDays: 7 }).length, 0);
  assert.equal(buildRecurringExpenseChecks({ transactions: [...transactions, expense("future", "2026-08-05")], todayIso: "2026-07-20", lookAheadDays: 30 })[0].expectedDate, "2026-08-05");
  const reviewed = buildRecurringExpenseChecks({ transactions, todayIso: "2026-08-12", lookAheadDays: 30 });
  assert.equal(reviewed[0].phase, "review");
  assert.equal(reviewed[0].patternKey, checks[0].patternKey);
  const split = transactions.flatMap(tx => [{ ...tx, amount: tx.amount / 2 }, { ...tx, id: `${tx.id}-split`, amount: tx.amount / 2 }]);
  assert.equal(buildRecurringExpenseChecks({ transactions: split, todayIso: "2026-07-20", lookAheadDays: 30 })[0].estimatedAmount, 100);
});

test("stable monthly utilities become a review check only after the grace period", () => {
  const transactions = [
    expense("t1", "2026-05-05"),
    expense("t2", "2026-06-05"),
    expense("t3", "2026-07-05"),
  ];

  assert.equal(buildRecurringExpenseChecks({ transactions, todayIso: "2026-08-11" }).length, 0);
  const checks = buildRecurringExpenseChecks({ transactions, todayIso: "2026-08-12" });
  assert.equal(checks.length, 1);
  assert.equal(checks[0].expectedDate, "2026-08-05");
  assert.equal(checks[0].reviewDate, "2026-08-12");
  assert.equal(checks[0].vendor, "Example Energy");
  assert.match(checks[0].patternKey, /^repeat-[0-9a-f]{8}$/);
  assert.deepEqual(checks[0].supportingRecords, transactions.map(({ id, date, amount }) => ({ id, date, amount })));
  assert.deepEqual(buildRecurringExpenseChecks({ transactions: [...transactions].reverse(), todayIso: "2026-08-12" }), checks);
});

test("irregular, unsupported, voided, and under-observed expenses do not create checks", () => {
  const irregular = [expense("t1", "2026-01-01"), expense("t2", "2026-02-01"), expense("t3", "2026-04-20")];
  const repairs = [expense("r1", "2026-05-01", { category: "Repairs" }), expense("r2", "2026-06-01", { category: "Repairs" }), expense("r3", "2026-07-01", { category: "Repairs" })];
  const voided = [expense("v1", "2026-05-01"), expense("v2", "2026-06-01"), expense("v3", "2026-07-01", { status: "voided" })];
  const twoOnly = [expense("o1", "2026-06-01"), expense("o2", "2026-07-01")];
  assert.deepEqual(buildRecurringExpenseChecks({ transactions: [...irregular, ...repairs, ...voided, ...twoOnly], todayIso: "2026-09-01" }), []);
});

test("active recurring rules suppress a matching inferred check", () => {
  const transactions = [expense("t1", "2026-05-05"), expense("t2", "2026-06-05"), expense("t3", "2026-07-05")];
  const checks = buildRecurringExpenseChecks({
    transactions,
    recurringTemplates: [{
      id: "rt1",
      description: "Example Energy monthly service",
      propertyId: "p1",
      unit: "Shared",
      type: "Expense",
      category: "Utilities",
      amount: 100,
      frequency: "Monthly",
      nextDueDate: "2026-08-05",
      reviewRequired: true,
      ownerUsePct: 0,
      active: true,
    }],
    todayIso: "2026-08-20",
  });
  assert.deepEqual(checks, []);
});

test("marking a missed cycle intentional resumes checking on the next expected cycle", () => {
  const transactions = [expense("t1", "2026-05-05"), expense("t2", "2026-06-05"), expense("t3", "2026-07-05")];
  const first = buildRecurringExpenseChecks({ transactions, todayIso: "2026-08-20" })[0];
  assert.ok(first);

  assert.equal(buildRecurringExpenseChecks({
    transactions,
    todayIso: "2026-08-20",
    acknowledgements: { [first.patternKey]: "2026-08-20" },
  }).length, 0);

  const resumed = buildRecurringExpenseChecks({
    transactions,
    todayIso: "2026-09-12",
    acknowledgements: { [first.patternKey]: "2026-08-20" },
  });
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].expectedDate, "2026-09-05");
});

test("old inferred monthly patterns stop producing overdue checks", () => {
  const transactions = [expense("t1", "2026-01-13"), expense("t2", "2026-02-13"), expense("t3", "2026-03-13")];
  assert.equal(buildRecurringExpenseChecks({ transactions, todayIso: "2026-05-20" }).length, 1);
  assert.deepEqual(buildRecurringExpenseChecks({ transactions, todayIso: "2026-09-24" }), []);
});

test("a matching bill reassigned from Shared to a unit does not create a missing-payment check", () => {
  const transactions = [
    expense("june", "2026-06-17"), expense("july", "2026-07-17"),
    expense("august", "2026-08-17", { servicePeriodStart: "2026-08-17", servicePeriodEnd: "2026-09-16" }),
    expense("september", "2026-09-17", { unit: "614", servicePeriodStart: "2026-09-17", servicePeriodEnd: "2026-10-16" }),
  ];
  assert.deepEqual(buildRecurringExpenseChecks({ transactions, todayIso: "2026-10-03" }), []);
  // Separate bills, unsupported coverage, and other properties must still be reviewed.
  for (const changes of [{ amount: 200 }, { propertyId: "p2" }, { servicePeriodStart: "2026-09-18" }, { status: "voided" }]) {
    assert.equal(buildRecurringExpenseChecks({ transactions: [...transactions.slice(0, 3), { ...transactions[3], ...changes } as Transaction], todayIso: "2026-10-03" }).length, 1);
  }
  assert.equal(buildRecurringExpenseChecks({ transactions: transactions.map((transaction) => ({ ...transaction, unit: transaction.unit === "Shared" ? "616" : "614" })), todayIso: "2026-10-03" }).length, 1);
});

test("future bills explain the reminder without changing the historical estimate or verifying payment", () => {
  const transactions = [expense("a","2026-05-05"),expense("b","2026-06-05"),expense("c","2026-07-05"),
    expense("future","2026-08-06",{ amount: 120 }), expense("other","2026-08-05",{ unit: "Other" })];
  const original = structuredClone(transactions);
  const checks = buildRecurringExpenseChecks({ transactions, todayIso: "2026-07-25", lookAheadDays: 30 });
  assert.equal(checks[0].estimatedAmount,100);
  assert.deepEqual(checks[0].futureBills?.map(row => row.id), ["future"]);
  const item = buildOperationsCalendarItems({ recurringExpenseChecks: checks })[0];
  assert.match(item.detail,/Future bill recorded 2026-08-06.*120.00.*Payment unconfirmed.*through today/);
  assert.equal(item.evidence?.records[0].id, "future");
  assert.deepEqual(transactions, original);
});
