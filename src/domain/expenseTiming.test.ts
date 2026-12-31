import test from "node:test";
import assert from "node:assert/strict";
import { cashRows, expenseRecognition, timingError } from "./expenseTiming.js";
import { buildTaxSummary, buildTaxLineDetailsCsvRows } from "../features/tax/taxSummary.js";
import { normalizeAndMigrateBackup, BACKUP_SCHEMA_VERSION } from "./backupMigrations.ts";
import { normalizeTransaction } from "../store/transactionStore.ts";
import { createFullYearDemoScenario } from "./demoScenario.ts";

const todayIso = "2027-01-10";
const bill = Object.freeze({ id: "bill", propertyId: "p", type: "Expense", category: "Utilities", amount: 150,
  date: "2026-12-26", servicePeriodStart: "2026-12-01", servicePeriodEnd: "2026-12-25",
  reconciled: true, bankImportId: "bank", taxChecked: true, receiptName: "receipt.pdf", ownerUsePctOverride: true });
const paid = { ...bill, expenseTiming: { state: "paid", scheduledDate: "2027-01-02", actualDate: "2027-01-04" } };
const report = (transactions: any[], yearFilter: string, extra = {}) => buildTaxSummary({ transactions, yearFilter, todayIso, ...extra });

test("year follows actual payment, while allocation and links use the original bill", () => {
  const before = structuredClone(paid);
  assert.equal(report([paid], "2026").totalExpenses, 0);
  const summary = report([paid], "2027", { effectiveTransactionDeductibleAmount: (row: any) => {
    assert.equal(row, paid);
    return 75;
  } });
  assert.equal(summary.totalExpenses, 75);
  assert.equal(summary.details.utilities[0].source, paid);
  assert.match(buildTaxLineDetailsCsvRows(summary), /2027-01-04/);
  assert.deepEqual(before, paid);
});

test("scheduled, processing, failed and unknown remain pending even with bank match, receipt and review", () => {
  for (const state of ["scheduled","processing","failed","unknown","unpaid"]) {
    const row = { ...bill, expenseTiming: { state, scheduledDate: "2027-01-02" } };
    for (const year of ["2026","2027"]) {
      const summary = report([row], year);
      assert.equal(summary.totalExpenses, 0);
      assert.equal(summary.timing.pending, state === "unpaid" ? 0 : 1);
    }
  }
  assert.equal(report([{ ...paid, reconciled: false, taxChecked: false, bankImportId: undefined }], "2027").totalExpenses, 150);
});

test("merchant charge and subsequent card repayment produce one deduction", () => {
  const charge = { ...bill, paymentMethod: "Credit card", expenseTiming: { state: "paid", actualDate: "2026-12-31" } };
  const transfer = { ...paid, id: "transfer", date: "2027-01-04", paymentMethod: "Credit card repayment", type: "Transfer" };
  assert.equal(report([charge, transfer], "2026").totalExpenses, 150);
  assert.equal(report([charge, transfer], "2027").totalExpenses, 0);
  assert.match(timingError({ ...transfer, type: "Expense" }, todayIso), /transfer/);
});

test("missing, invalid, future and contradicted payments are held for review", () => {
  for (const actualDate of ["","2026-02-29","2027-01-11"]) {
    assert.equal(cashRows([{ ...bill, expenseTiming: { state: "paid", actualDate } }], todayIso).length, 0);
  }
  for (const status of ["initiated","failed"]) assert.equal(expenseRecognition({ ...paid, sourceConfirmation: { status } }, todayIso).date, "");
});

test("migration preserves original dates, evidence, filed amounts and explicit timing without inferring payment", () => {
  const filed = { "2026|all": { utilities: 150, overrideNotes: { utilities: "Filed amount" } } };
  const data = { ...createFullYearDemoScenario(), transactions: [bill, { ...paid, id: "new" }], taxFiledAmountOverrides: filed };
  const restored = normalizeAndMigrateBackup({ schemaVersion: BACKUP_SCHEMA_VERSION, appVersion: "1.11.18",
    exportedAt: "2027-01-10T00:00:00Z", data }).backup.data as any;
  const [old, explicit] = restored.transactions.map(normalizeTransaction);
  assert.equal(old.expenseTiming, undefined);
  assert.equal(old.taxChecked, true);
  assert.equal(old.bankImportId, bill.bankImportId);
  assert.equal(old.ownerUsePctOverride, true);
  assert.equal(old.date, bill.date);
  assert.deepEqual(explicit.expenseTiming, paid.expenseTiming);
  assert.deepEqual(restored.taxFiledAmountOverrides, filed);
  const summary = report([old], "2026", { filedAmounts: restored.taxFiledAmountOverrides["2026|all"] });
  const line = summary.computedFiledRows.find((row: any) => row.field === "utilities");
  assert.equal(line.filedAmount, 150);
  assert.equal(line.note, "Filed amount");
  assert.equal(line.computedAmount, 0);
  assert.equal(summary.timing.pending, 1);
  assert.equal(report([old], "2026", { expenseBasis: "ledger" }).totalExpenses, 150);
  assert.equal(report([old], "2026").totalExpenses, 0);
});
