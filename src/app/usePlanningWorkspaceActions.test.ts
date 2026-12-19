import test from "node:test";
import assert from "node:assert/strict";
import { usePlanningWorkspaceActions } from "./usePlanningWorkspaceActions.js";
import { buildPlanningMilestones, buildPlanningRecommendedMoves } from "../domain/planning.ts";

const lease = { propertyId: "p", unit: "616", startDate: "2026-10-02", endDate: "2027-01-02", monthlyRent: 1550 };
const scope = { today: "2026-12-19", properties: [], usePeriods: [] };

test("a lease end cannot silently create a vacancy, including from an old Overview action", () => {
  const milestones = buildPlanningMilestones({ ...scope, leases: [lease as never] });
  assert.equal(milestones[0].leaseEnd, true);
  const moves = buildPlanningRecommendedMoves({ milestones, summary: {} as never, reserveGap: 0, decisionComparison: {} as never });
  assert.ok(!moves.some(move => move.id === "next-milestone"));
  let tab = "";
  const actions = usePlanningWorkspaceActions({
    planningMilestones: milestones, setPlanningSubtab: (value: string) => { tab = value; },
    setPlanningScenarioEvents: () => assert.fail("must not write events"),
  } as never);
  actions.applyPlanningRecommendedMove({ id: "next-milestone" });
  assert.equal(tab, "rent");
  assert.deepEqual(buildPlanningMilestones({ ...scope, leases: [{ ...lease, agreementType: "fixed_then_month_to_month" } as never] }), []);
});

test("re-rent drafts honor zero downtime, the last occupied day and later renewal dates", () => {
  for (const [downtimeDays, usableRenewal, expected] of [[0, "", "2027-01-03"], [21, "", "2027-01-24"], [21, "2027-02-03", "2027-02-03"]]) {
    const row = { ...lease, nextTurnoverDate: lease.endDate, milestoneKind: "Lease end", downtimeDays, usableRenewal };
    let date = "";
    const actions = usePlanningWorkspaceActions({
      todayIso: scope.today, planningDecisionComparison: { upsideUnits: [row] },
      planningTurnoverPlanner: { rows: [row] }, planningRentStrategy: { rows: [] },
      planningUnitEconomicsRows: [], setNotice() {}, setPlanningSubtab() {},
      setPlanningEventDraft(update: (previous: object) => { date: string }) { date = update({}).date; },
    } as never);
    actions.applyPlanningScenarioTemplate("re_rent");
    assert.equal(date, expected);
  }
});
