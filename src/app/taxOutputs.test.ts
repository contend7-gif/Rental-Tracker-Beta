import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTaxUseDaysSummary, lineTwo } from "./taxUseDays.js";
import { useTaxPacketReportingController } from "./useTaxPacketReportingController.js";
import { scheduleEWorksheetPages, scheduleEWorksheetPageText } from "../domain/reporting.ts";
import { getLoanReviewIssues } from "../features/loans/loanReview.js";
import { buildTaxPacketSummary, buildTaxLineDetailsCsvRows, buildTaxSummary } from "../features/tax/taxSummary.js";

const propertyId = "p";
const leases = [["616","01-01","08-09"],["616","08-12","09-18"],["616","10-02","12-31"],["614","01-01","02-14"]]
  .map(([unit,start,end]) => ({ propertyId, unit, startDate: "2026-" + start, endDate: "2026-" + end }));
const periods = [["614","Owner-Occupied","02-21","12-31"],["614","Vacant","02-15","02-20"],
  ["616","Vacant","08-10","08-11"],["616","Vacant","09-19","10-01"]]
  .map(([unit,useType,start,end]) => ({ propertyId, unit, useType, startDate: "2026-" + start, endDate: "2026-" + end }));
const scope = { yearFilter: "2026", todayIso: "2026-12-19", properties: [{ id: propertyId, name: "Duplex" }],
  propertyNameById: { p: "Duplex" }, units: ["616","614","Shared"].map(name => ({ propertyId, name })),
  leases, usePeriods: periods, taxDayOverrides: {}, snapshotPropertyFilter: "all", snapshotUnitFilter: "all" };

function reports(provisional = false, pending = false, entries = {}) {
  const output: Record<string,string> = {};
  let controls: any;
  function Harness() {
    controls = useTaxPacketReportingController({
      ...scope, propertyFilter: "all", unitFilter: "all", isTaxActive: true,
      taxSnapshot: { useDays: buildTaxUseDaysSummary(scope), filedAmountOverrides: provisional ?
        { insurance: { estimatedFromEscrow: true, estimatedAmount: 200, rentalUseApplied: true } } : {} },
      taxFiledAmountOverrides: entries, taxReadinessSummary: {}, assets: [], documents: [], loans: [], loanPayments: [], tenantLedgerEntries: [],
      activeTx: ["Taxes","Repairs"].map((category,i) => ({ id: category, type: "Expense", category,
        propertyId, date: "2026-01-01", expenseTiming: pending ? undefined : { state: "paid", actualDate: "2026-01-01" }, amount: i ? 10000.036 : 9889.036 })),
      currency: (n: number) => n.toFixed(2), formatUnitLabel: String, formatPropertyLabel: String,
      escapeHtml: String, sanitizeFileNamePart: String, printHtmlDocument: () => false,
      downloadTextAsFile: (content: string, name: string) => { output[name.endsWith(".fdf") ? "schedule-e-form" : name.split("-").slice(0,2).join("-")] = content; },
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  controls.exportScheduleEReport();
  controls.exportScheduleEFilledPdf();
  controls.exportScheduleEFormFdf();
  controls.printTaxPacket();
  return { output, summary: controls.taxReportingSummary, home: controls.dashboardSchedule };
}

test("Home planning and filed net stay outside the worksheet, packet and IRS form export", () => {
  const baseline = reports();
  const filed = reports(false, false, { "2026|all": { scheduleENet: -705.01 } });
  const withoutTimestamp = (output: Record<string,string>) => ({
    ...output, "schedule-e": output["schedule-e"].replace(/^Generated At,[^\n]+$/m, "Generated At"),
  });
  assert.deepEqual(withoutTimestamp(filed.output), withoutTimestamp(baseline.output));
  assert.equal(filed.home.filed, -705.01);
  assert.deepEqual(filed.summary.filedDifferences, baseline.summary.filedDifferences);
  assert.equal(reports(false, false, { "2025|all": { scheduleENet: 0 } }).home.filed, null);
  const pending = reports(false, true);
  assert.equal(pending.home.planning.totalExpenses, 19889.08);
  assert.equal(pending.summary.totalExpenses, 0);
  assert.equal(pending.output["schedule-e-form"], undefined);
});

test("unknown payment dates block form data and surface on planning outputs", () => {
  const { output, summary } = reports(false, true);
  assert.equal(summary.timing.pending, 2);
  assert.equal(summary.totalExpenses, 0);
  assert.equal(output["schedule-e-form"], undefined);
  for (const key of ["schedule-e", "filled-schedule", "tax-prep"]) assert.match(output[key], /Unresolved payment dates excluded: 2/);
});

test("overlapping duplex days and projections stay out of line 2 across actual export callbacks", () => {
  const { rows, totals } = buildTaxUseDaysSummary(scope);
  assert.equal(totals.fairRentalDays, 395);
  assert.deepEqual(rows.map((r: any) => [r.fairRentalDays,r.ownerDays,r.vacantDays,r.projected.rental,r.projected.owner]),
    [[350,0,15,12,0],[45,314,6,0,12]]);
  assert.equal(lineTwo([rows[0]]).fairRentalDays, undefined);
  const closed = buildTaxUseDaysSummary({ ...scope, todayIso: "2027-01-01" });
  assert.equal(lineTwo([closed.rows[0]]).fairRentalDays, 350);
  assert.equal(lineTwo([closed.rows[1]]).personalUseDays, undefined);
  const { output, summary } = reports();
  assert.equal(summary.totalExpenses, 19889.08);
  assert.equal(summary.netRentalIncomeLoss, -19889.08);
  const copy = scheduleEWorksheetPageText(scheduleEWorksheetPages(summary.worksheet)[0]);
  for (const text of [copy, output["schedule-e"], output["filled-schedule"], output["tax-prep"]]) {
    assert.match(text, /Unit 616: 350 rental/);
    assert.match(text, /Unit 614: 45 rental, 314 owner/);
    assert.match(text, /projections after 2026-12-19/);
    assert.doesNotMatch(text, /395/);
    assert.match(text, /19889.08/);
  }
  const fdf = output["schedule-e-form"];
  assert.doesNotMatch(fdf, /Table_Line2/);
  assert.match(fdf, /Line20.*19889.08/);
  assert.match(fdf, /Line21.*-19889.08/);
});

test("provisional amounts are labeled on human-readable outputs and withheld from unlabeled form data", () => {
  const { output } = reports(true);
  assert.equal(output["schedule-e-form"], undefined);
  for (const text of Object.values(output)) assert.match(text, /Provisional escrow-derived insurance estimate/);
});

test("linked annual escrow evidence replaces estimates and duplicate loan allocations, retaining PMI and review", () => {
  const loan = { id: "l", propertyId, yearEndReviews: [{ year: "2026", escrowInsurancePaid: 900 }] };
  const transactions = ["Taxes","Insurance"].map(category => ({ id: category, category, propertyId, amount: 900, type: "Expense", date: "2026-11-12" }));
  const args = { yearFilter: "2026", todayIso: scope.todayIso, loans: [loan], transactions,
    escrowDisbursements: transactions.map(tx => ({ ...tx, loanId: "l", linkedTransactionId: tx.id })),
    loanPayments: [{ loanId: "l", paymentDate: "2026-11-01", escrow: 2000, mortgageInsurance: 55, interest: 700 }],
    escrowEstimateSupport: { insurance: { estimatedFromEscrow: true, estimatedAmount: 1100 } } };
  const summary = buildTaxSummary(args);
  assert.equal(summary.totals.taxes, 900);
  assert.equal(summary.totals.insurance, 955);
  assert.equal(summary.totals.pmi, 55);
  const packet = buildTaxPacketSummary(args);
  assert.equal(packet.loanSummary.reviewedEscrowTaxes, 900);
  assert.equal(packet.loanSummary.reviewedEscrowInsurance, 900);
  const keys = (context: any) => getLoanReviewIssues(loan, context).map((issue: any) => issue.key);
  assert.ok(!keys(args).includes("property_tax_escrow_missing"));
  assert.ok(keys(args).includes("missing_1098_review"));
  assert.ok(keys({ ...args, transactions: [] }).includes("escrow_link_review"));
  for (const changes of [{ loanId: "other" }, { propertyId: "elsewhere" }, { date: "2025-11-12" }]) {
    assert.ok(keys({ ...args, escrowDisbursements: [{ ...args.escrowDisbursements[0], ...changes }] }).includes("property_tax_escrow_missing"));
  }
});

test("rounding is per property and line with an explicit source CSV reconciliation", () => {
  const transactions = ["p","p","q"].map(propertyId => ({ propertyId, type: "Expense", category: "Repairs", amount: 1.005, date: "2026-05-01", expenseTiming: { state: "paid", actualDate: "2026-05-01" } }));
  const summary = buildTaxSummary({ transactions, yearFilter: "2026" });
  assert.equal(summary.totalExpenses, 3.02);
  assert.match(buildTaxLineDetailsCsvRows(summary), /rounding,Display rounding only,p,,,-0.01/);
  assert.equal(transactions[0].amount, 1.005);
});

test("a payout only replaces its own property estimate", () => {
  const summary = buildTaxSummary({
    yearFilter: "2026",
    transactions: [{ id: "t", type: "Expense", date: "2026-06-01", expenseTiming: { state: "paid", actualDate: "2026-06-01" }, propertyId: "p", category: "Insurance", amount: 800 }],
    escrowByProperty: ["p","q"].map(propertyId => ({ propertyId, insurance: { estimatedAmount: 123, estimatedFromEscrow: true, rentalUseApplied: true } })),
  });
  assert.deepEqual(summary.propertyAmounts.insurance, { p: 800, q: 123 });
  assert.equal(summary.totals.insurance, 923);
});
