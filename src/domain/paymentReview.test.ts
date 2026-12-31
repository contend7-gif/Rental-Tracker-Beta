import test from "node:test";
import assert from "node:assert/strict";
import { captureTaxVersion, compareTaxVersion, historyQueue, statementEvidence, statementSuggestion } from "./paymentReview.js";
import { buildTaxSummary } from "../features/tax/taxSummary.js";
import { BACKUP_SCHEMA_VERSION, normalizeAndMigrateBackup } from "./backupMigrations.ts";
import { createFullYearDemoScenario } from "./demoScenario.ts";

const todayIso = "2027-01-10";
const statement = { importedTransactionId: "t", date: "2027-01-03", amount: -75, description: "Water service" };
const expense = { id: "t", type: "Expense", category: "Utilities", date: "2026-12-21", amount: 75,
  propertyId: "p", reconciled: true, paymentMethod: "ACH", bankImportId: "fit1" };
const linked = { ...expense, bankStatementEvidence: statementEvidence(statement) };
const report = (tx: any, yearFilter = "2027", filedAmounts = {}) =>
  buildTaxSummary({ transactions: [tx], todayIso, yearFilter, filedAmounts });
const paid = { ...linked, expenseTiming: { state: "paid", actualDate: "2027-01-04" } };

test("statement date remains a suggestion across calendar years until confirmed", () => {
  assert.equal(statementSuggestion(expense, [], todayIso), null);
  assert.equal(statementSuggestion(expense, [statement], todayIso)?.canPrefill, true);
  assert.equal(statementSuggestion(linked, [], todayIso)?.date, statement.date);
  for (const year of ["2026","2027"]) {
    assert.equal(report(linked, year).timing.pending, 1);
    assert.equal(report(linked, year).totalExpenses, 0);
  }
  assert.equal(report(paid, "2026").totalExpenses, 0);
  assert.equal(report(paid).totalExpenses, 75);
  assert.equal(statementSuggestion(paid, [], todayIso), null);
  assert.equal(report(paid).details.utilities[0].date, "2027-01-04");
});

test("ambiguous, credit, pending, failed, unmatched and conflicting evidence cannot prefill payment", () => {
  for (const patch of [{ amount: 75 }, { amount: -75.01 }, { date: "2027-01-11" }, { date: "bad" },
    { description: "Scheduled payment" }, { description: "Credit card payment" }, { importedTransactionId: "other" }]) {
    assert.equal(statementSuggestion(expense, [{ ...statement, ...patch }], todayIso), null);
  }
  assert.equal(statementSuggestion(expense, [statement, statement], todayIso), null);
  assert.equal(statementSuggestion(linked, [{ ...statement, date: "2027-01-04" }], todayIso), null);
  for (const patch of [{ reconciled: false }, { sourceConfirmation: { status: "failed" } }, { type: "Transfer" },
    { expenseTiming: { state: "unpaid" } }, { paymentMethod: "Credit card repayment" }]) {
    assert.equal(statementSuggestion({ ...linked, ...patch }, [], todayIso), null);
  }
  assert.equal(statementSuggestion({ ...linked, paymentMethod: "Credit card" }, [], todayIso)?.canPrefill, false);
});

test("historical queue includes older years and isolates property, voids and completed records", () => {
  const rows = historyQueue([linked, paid, { ...expense, propertyId: "other" }, { ...expense, status: "voided" },
    { ...expense, id: "old", date: "2024-01-01" }], { propertyFilter: "p", todayIso, bankRows: [statement] });
  assert.deepEqual(rows.map((row: any) => row.tx.id), ["old","t"]);
  assert.equal(rows[1].suggestion.date, statement.date);
});

test("versioned comparisons keep filed entries separate from computed changes through backup restore", () => {
  const filed = { utilities: 0, overrideNotes: { utilities: "Return" } };
  const save = (row: any, label: string) => captureTaxVersion(report(row,"2027",filed), "2027|p", label, todayIso);
  const first = save(linked, "Before");
  const second = save(paid, "After");
  const moved = save({ ...paid, expenseTiming: { state: "paid", actualDate: "2027-01-05" } }, "Date change");
  const diff = compareTaxVersion(first, second);
  assert.equal(diff.lineChanges.length, 1);
  assert.equal(diff.lineChanges[0].old.filedAmount, 0);
  assert.equal(diff.lineChanges[0].now.computedAmount, 75);
  assert.equal(diff.paymentChanges[0].now.date, "2027-01-04");
  assert.equal(compareTaxVersion(second, moved).paymentChanges.length, 1);
  assert.equal(compareTaxVersion(second, moved).lineChanges.length, 0);
  assert.equal(compareTaxVersion(second, first).paymentChanges[0].now, undefined);
  filed.overrideNotes.utilities = "Revised note";
  assert.equal(compareTaxVersion(second, save(paid,"Later")).lineChanges.length, 1);
  assert.equal(first.totalExpenses, 0);
  const data = { ...createFullYearDemoScenario(), taxVersions: [second, first], transactions: [linked] };
  const restored = normalizeAndMigrateBackup(JSON.parse(JSON.stringify({ data, schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: "1.11.18", exportedAt: "2027-01-10T00:00:00Z" }))).backup.data as any;
  assert.deepEqual(restored.taxVersions, [second,first]);
  assert.deepEqual(restored.transactions[0].bankStatementEvidence, linked.bankStatementEvidence);
});
