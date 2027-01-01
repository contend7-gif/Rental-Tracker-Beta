import test from "node:test";
import assert from "node:assert/strict";
import { homeSchedule, enteredNet } from "./homeSchedule.js";
import { buildTaxSummary, buildTaxPacketSummary, buildTaxLineDetailsCsvRows } from "../features/tax/taxSummary.js";
import { ledgerTimingLabel } from "../domain/expenseTiming.js";
import { groupPaymentHistory, paymentSuggestion } from "../domain/paymentReview.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useTaxWorkspaceController } from "./useTaxWorkspaceController.js";
import { useDashboardStatCards } from "./useDashboardStatCards.js";

const bill = { id: "one", date: "2026-12-28", vendor: "Water", amount: 120, deductibleAmount: 60,
  propertyId: "p", unit: "Shared", type: "Expense", category: "Utilities" };
const args = { yearFilter: "2026", todayIso: "2027-02-01", propertyFilter: "p", taxReadinessSummary: { status: "ready" } };
function compare(transactions: any[], extra = {}) {
  const scope = { ...args, transactions, ...extra };
  const paid = buildTaxSummary(scope);
  const csv = buildTaxLineDetailsCsvRows(paid);
  const result = homeSchedule(scope, paid, buildTaxPacketSummary(scope));
  assert.equal(buildTaxLineDetailsCsvRows(paid), csv);
  return { ...result, paid };
}

test("Home alone assumes ledger dates and uses paid dates across years without duplication", () => {
  const rows = [bill, { ...bill, id: "next", expenseTiming: { state: "paid", actualDate: "2027-01-01" } },
    { ...bill, id: "prior", date: "2025-12-31", expenseTiming: { state: "paid", actualDate: "2026-01-02" } },
    ...["unpaid","failed","scheduled","processing"].map(state => ({ ...bill, id: state, expenseTiming: { state, scheduledDate: bill.date } })),
    { ...bill, id: "else", propertyId: "q" }];
  const before = structuredClone(rows);
  const result = compare(rows);
  assert.equal(result.assumed, 1);
  assert.equal(result.pending, 4);
  assert.equal(result.paid.totalExpenses, 60);
  assert.equal(result.planning.totalExpenses, 120);
  assert.equal(result.reviewed, false);
  assert.equal(compare(rows, { yearFilter: "2027" }).planning.totalExpenses, 60);
  assert.doesNotMatch(buildTaxLineDetailsCsvRows(result.paid), /,one/);
  assert.deepEqual(rows, before);
});

test("ledger assumption replaces provisional escrow for its property only", () => {
  const result = compare([{ ...bill, category: "Insurance" }], {
    escrowEstimateSupport: { insurance: { estimatedAmount: 100, estimatedFromEscrow: true, rentalUseApplied: true } }
  });
  assert.equal(result.paid.totalExpenses, 100);
  assert.equal(result.planning.totalExpenses, 60);
  assert.equal(result.provisional, true);
});

test("review status checks evidence and packet, never calendar or inferred filing", () => {
  for (const value of [null,undefined,""," ","invalid",false]) assert.equal(enteredNet(value), null);
  assert.equal(compare([], { filedAmounts: { utilities: 45 } }).filed, null);
  assert.equal(compare([], { filedAmounts: { scheduleENet: 0 } }).filed, 0);
  assert.equal(compare([], { filedAmounts: { scheduleENet: -520 } }).filed, -520);
  assert.equal(compare([], { taxReadinessSummary: { status: "ready", reviewCount: 1 } }).reviewed, false);
  const paid = { ...bill, expenseTiming: { state: "paid", actualDate: bill.date }, taxChecked: true };
  assert.equal(compare([paid]).reviewed, false);
  const result = compare([{ ...paid, bankImportId: "bank", reconciled: true }], { documents: [{ transactionId: bill.id, id: "receipt" }] });
  assert.equal(result.reviewed, true);
  assert.equal(result.filed, null);
  assert.equal(ledgerTimingLabel([bill,paid], args), "Ledger dates | 1 payment date to review");
});

test("group by vendor and ledger month within property and only preview explicit evidence", () => {
  const rows = [bill,{ ...bill, vendor: " water " },{ ...bill, propertyId: "q" },{ ...bill, date: "2027-01-01" }];
  assert.deepEqual(groupPaymentHistory(rows.map(tx => ({tx}))).map(g => g.rows.length),[2,1,1]);
  const suggest = (text: string, paymentMethod = "ACH") => paymentSuggestion({ ...bill, paymentMethod,
    sourceConfirmation: { text, status: "completed" } }, [], args.todayIso);
  assert.equal(suggest("Payment date: 01/02/2027")?.date,"2027-01-02");
  assert.equal(suggest("Paid on 2026-12-30", "Credit card"),null);
  assert.equal(suggest("Merchant charge date: 2026-12-30", "Credit card")?.date,"2026-12-30");
  for (const text of ["Due date: 2026-12-30","Scheduled payment date: 2026-12-30","Paid on 2027-02-30","Paid on 2026-12-30. Paid on 2027-01-01"]) assert.equal(suggest(text),null);
  assert.equal("expenseTiming" in bill, false);
});


test("saving a filed loss or zero is scoped and reversible without touching line entries", () => {
  let saved: any = { "2026|p": { utilities: 50 }, "2025|p": { scheduleENet: -90 } };
  const initial = structuredClone(saved);
  let controller: any, allowed = false;
  function Form() {
    controller = useTaxWorkspaceController({ ...args, activeTx: [], appSettings: {}, assets: [], escrowDisbursements: [],
      leases: [], loanPayments: [], loans: [], properties: [], propertyNameById: {}, units: [], usePeriods: [],
      taxDayOverrides: {}, taxCarryoverByScope: {}, unitFilter: "all", taxFiledAmountOverrides: saved,
      requirePermission: () => allowed, setTaxFiledAmountOverrides: (fn: any) => { saved = fn(saved); },
    } as any);
    return null;
  }
  renderToStaticMarkup(createElement(Form));
  const update = (value: string) => controller.setTaxFiledAmountOverride(controller.carryoverScope,"scheduleENet",value);
  update("-350");
  assert.deepEqual(saved, initial);
  allowed = true;
  update("-350");
  assert.equal(saved["2026|p"].scheduleENet,-350);
  update("0");
  assert.equal(saved["2026|p"].scheduleENet,0);
  update("");
  assert.deepEqual(saved,initial);
});

test("Home shows a filed net only for all units and keeps the two calculations separate", () => {
  const comparison = compare([bill], { filedAmounts: { scheduleENet: -12 } });
  let card: any;
  function Home({ unitFilter }: { unitFilter: string }) {
    card = useDashboardStatCards({ unitFilter, dashboardSchedule: comparison, taxReportingSummary: comparison.paid,
      metrics: { mortgagePaid: 0 }, taxSnapshot: { metrics: {} } } as any).find((item: any) => item.id === "scheduleE");
    return null;
  }
  renderToStaticMarkup(createElement(Home, { unitFilter: "all" }));
  assert.equal(card.value,"$0.00");
  assert.equal(card.comparison.planning,-60);
  assert.equal(card.comparison.filed,-12);
  renderToStaticMarkup(createElement(Home, { unitFilter: "Unit A" }));
  assert.equal(card.comparison.filed,null);
});
