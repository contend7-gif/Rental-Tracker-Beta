import test from "node:test";
import assert from "node:assert/strict";
import { postedIncomeTotals } from "./useTaxOverviewModel.js";
import { buildTaxPacketSummary, tenantPostingWarnings } from "../features/tax/taxSummary.js";
import { buildYearEndChecklist } from "../features/tax/yearEndChecklist.js";
import { deriveRentCollectionSummary } from "../features/dashboard/dashboardDerived.js";
import { readinessCounts } from "../features/tax/taxPresentation.js";
import { paymentEvidence, transactionAllocation, transactionReconciliationStatusLabel } from "../features/transactions/transactionPresentation.js";

const lease = { id: "l", propertyId: "p", unit: "A" };
const charge = { id: "c", leaseId: "l", kind: "charge", date: "2026-01-01", memo: "January rent", amount: 1400 };
const payment = { id: "pay", leaseId: "l", kind: "payment", date: "2025-12-30", transactionId: "income", amount: 1400, accountingTreatment: "rent_income" };
const income = { id: "income", propertyId: "p", date: payment.date, rentPeriod: "2026-01", type: "Income", category: "Rent", amount: 1400 };
const base = { yearFilter: "2026", leases: [lease], tenantLedgerEntries: [charge, payment], transactions: [income], taxReadinessSummary: { status: "ready" } };

test("advances and later linked receipts satisfy charges without changing tax years", () => {
  const before = JSON.stringify(base);
  for (const propertyFilter of ["all", "p"]) {
    const packet = buildTaxPacketSummary({ ...base, propertyFilter });
    assert.equal(packet.openItems.length, 0);
    assert.equal(packet.scheduleSummary.totals.rentalIncome, 0);
  }
  assert.equal(buildTaxPacketSummary({ ...base, yearFilter: "2025" }).scheduleSummary.totals.rentalIncome, 1400);
  assert.deepEqual(tenantPostingWarnings({ ...base, tenantLedgerEntries: [charge, { ...payment, date: "2026-01-03" }], transactions: [{...income, date: "2026-01-03"}] }), []);
  assert.equal(JSON.stringify(base), before);
});

test("void, unrelated, partial or missing links keep full grouped record targets and preliminary status", () => {
  for (const transactions of [[], [{ ...income, status: "void" }], [{ ...income, type: "Transfer" }], [{ ...income, propertyId: "another" }], [{ ...income, amount: 100 }]]) {
    const packet = buildTaxPacketSummary({ ...base, transactions, tenantLedgerEntries: [...base.tenantLedgerEntries, { ...charge, id: "second", date: "2026-02-01" }] });
    assert.equal(packet.readiness.key, "preliminary");
    assert.equal(packet.openItems.length, 1);
    assert.deepEqual(packet.openItems[0].entries.map(row => [row.leaseId, row.sourceId]), [["l","c"],["l","second"]]);
  }
  assert.deepEqual(tenantPostingWarnings({ ...base, propertyFilter: "other", transactions: [] }), []);
  assert.equal(tenantPostingWarnings({ ...base, tenantLedgerEntries: [charge, { ...payment, leaseId: "other" }] }).length, 1);
});

test("a single posted receipt cannot cover two full charges", () => {
  const warnings = tenantPostingWarnings({ ...base, tenantLedgerEntries: [...base.tenantLedgerEntries, { ...charge, id: "next", date: "2026-02-01" }] });
  assert.deepEqual(warnings.map(row => row.sourceId), ["next"]);
});

test("Home rent months, receipt years and fees use independent amounts", () => {
  const prior = [income, { ...income, id: "advance2", date: "2025-12-31" }, { ...income, id: "fees", category: "Pet and cleaning fees", amount: 800 }];
  const current = [{ ...income, id: "current", date: "2026-02-01", rentPeriod: "2026-02", amount: 16070 }];
  assert.deepEqual(postedIncomeTotals(prior), { rentalIncome: 2800, otherIncome: 800 });
  assert.equal(postedIncomeTotals(current).rentalIncome, 16070);
  assert.equal(deriveRentCollectionSummary({ transactions: [...prior,...current], yearFilter: "2026" }).collectedYtd, 18870);
  const packet = buildTaxPacketSummary({ yearFilter: "2025", transactions: prior });
  assert.equal(packet.documentChecklist.expenseSupportGaps.length, 0);
  assert.equal(packet.scheduleSummary.totals.otherIncome, 800);
});

test("allocation uses effective amounts, preserves cents and never changes sign-off", () => {
  const source = Object.freeze({ amount: 45.28, ownerUsePctOverride: true, ownerUsePct: 20 / 45.28, rentalUsePct: 0.5, taxChecked: false });
  const split = transactionAllocation(source, () => 25.28 / 45.28, () => 25.28);
  assert.deepEqual(split, { rentalPct: "55.83", ownerPct: "44.17", rentalAmount: 25.28, ownerAmount: 20, override: true, deductibleAmount: 25.28 });
  assert.equal(transactionAllocation(source, () => 0.5, () => 0).deductibleAmount, 0);
  assert.equal(source.taxChecked, false);
});

test("scheduled autopay, confirmation, bank match and review stay independent with overlapping evidence checks", () => {
  const source = Object.freeze({ id: "bill", type: "Expense", description: "Auto Pay scheduled next January", reconciled: true, taxChecked: false });
  assert.equal(transactionReconciliationStatusLabel(source), "Scheduled");
  assert.equal(paymentEvidence(source).payment, "Scheduled only");
  assert.equal(paymentEvidence(source).matched, false);
  assert.equal(paymentEvidence({ ...source, sourceConfirmation: { status: "completed" } }).paid, true);
  assert.equal(paymentEvidence({ ...source, bankImportId: "b" }).matched, true);
  assert.equal(paymentEvidence({ ...source, bankImportId: "b" }).taxReviewed, false);
  const row = { source, sourceType: "transaction", documentCount: 0 };
  const checks = buildYearEndChecklist({ taxReportingSummary: { details: { utilities: [row,row] } } });
  assert.deepEqual([checks.paymentCount,checks.receiptCount,checks.overlap,checks.uniqueCount],[1,1,1,1]);
});

test("support totals count income separately from expense gaps and do not add review counts", () => {
  const packet = buildTaxPacketSummary({ yearFilter: "2025", transactions: [{ ...income, category: "Cleaning fee" }] });
  const counts = readinessCounts({ taxPacketSummary: packet, taxReadinessSummary: { reviewCount: 1 } });
  assert.equal(counts.supportWarnings, 1);
  assert.equal(counts.sourceWarnings, 1);
  assert.equal(packet.documentChecklist.expenseSupportGaps.length, 0);
  assert.equal(packet.documentChecklist.rentIncomeSupportWarnings[0].sourceId, "income");
});

test("a charge and a payment referencing the same receipt cannot use it for different charges", () => {
  const next = { ...charge, id: "next", date: "2026-02-01", transactionId: "income" };
  const warnings = tenantPostingWarnings({ ...base, tenantLedgerEntries: [...base.tenantLedgerEntries, next] });
  assert.deepEqual(warnings.map(row => row.sourceId), ["next"]);
});
