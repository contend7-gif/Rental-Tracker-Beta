import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useLoanWorkspaceController } from "../app/useLoanWorkspaceController.js";
import { createLoanActions } from "../store/loanStore.ts";
import { buildEscrowAllocationEstimate } from "../domain/taxEscrow.ts";
import { buildOwnerPeriodReport } from "../domain/reporting.ts";
import { buildTaxSummary } from "../features/tax/taxSummary.js";
import { projectedAmortizationRows } from "../domain/loans.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { buildLoanPaymentDraft, deriveObservedLoanDefaults } from "./loans.ts";
import { escrowForDate, loanMonth, scheduleEscrowChange } from "./loanSchedule.ts";

test("editing escrow preserves payments, YTD summaries, prior reports and the current fallback", () => {
const loan={id:"loan",propertyId:"p",lender:"Fictional",rate:5,originalBalance:110000,currentBalance:100000,
  scheduledPI:700,scheduledEscrow:300,scheduledMortgageInsurance:10,defaultExtraPrincipal:0,
  nextPayment:"2027-01-30",originatedOn:"2025-01-01",interestYTD:400,principalYTD:300,escrowYTD:640};
let loans=[loan];
const payments=["2025-12-30","2026-12-30"].map((paymentDate,i)=>({id:"pay"+i,loanId:loan.id,paymentDate,escrow:320,
  principal:300,interest:400,mortgageInsurance:10,scheduledPI:700,extraPrincipal:0,totalPayment:1030,deductibleInterest:200}));
const saved=structuredClone(payments);
const actions=createLoanActions({getLoans:()=>loans,getLoanPayments:()=>payments,setLoans:f=>loans=f(loans),
  setLoanPayments:()=>assert.fail("Loan edit must not write payments"),appendActivityLog:()=>{}});
function estimate(year){
  return buildEscrowAllocationEstimate({loans,loanPayments:payments,currentYear:"2026",year,propertyFilter:"p",unitFilter:"all",
    escrowDisbursements:[],transactions:[],directInsuranceAmount:0,directTaxesAmount:0,insuranceOverridden:false,taxesOverridden:false});
}
function report(year){
 const scope={loans,loanPayments:payments,transactions:[],propertyFilter:"p",yearFilter:year};
 const tax=buildTaxSummary(scope);
 return {owner:buildOwnerPeriodReport({...scope,startDate:year+"-01-01",endDate:year+"-12-31"}),tax:tax.totals,net:tax.netRentalIncomeLoss};
}
const before=["2025","2026"].map(report);
const estimates=["2025","2026"].map(estimate);
let controller;
function Edit(){
 const c=useLoanWorkspaceController({loans,loanPayments:payments,actions,todayIso:"2026-12-31",propertyFilter:"p",properties:[],
   observedLoanDefaultsById:{},prefetchDialog:()=>{},setView:()=>{},requirePermission:()=>true,setNotice:()=>{}});
 if(!c.editingLoanId)c.startEditLoan(loan);
 else if(!c.loanDraft.changeTest)c.setLoanDraft({...c.loanDraft,changeTest:true,escrowEffectiveDate:"2027-02-28",newEscrow:"360"});
 controller=c;
 return null;
}
renderToStaticMarkup(createElement(Edit));
controller.saveLoan();
assert.deepEqual(payments,saved);
assert.deepEqual(["2025","2026"].map(report),before);
assert.deepEqual(["2025","2026"].map(estimate),estimates);
assert.deepEqual(estimates.map(x=>x.escrowTotal),[320,640]);
assert.deepEqual([loans[0].interestYTD,loans[0].principalYTD,loans[0].escrowYTD],[400,300,640]);
assert.equal(loans[0].scheduledEscrow,300);
const edited = JSON.parse(JSON.stringify(loans[0]));
assert.deepEqual(edited.escrowSchedule,[{effectiveDate:"2027-02-28",amount:360}]);
const defaults = deriveObservedLoanDefaults(edited,payments);
assert.equal(deriveObservedLoanDefaults(edited,[{...payments[1],paymentDate:"2026-12-28"}]).nextPayment,"2027-01-30");
assert.equal(deriveObservedLoanDefaults({...edited,nextPayment:"2026-12-30"},payments).nextPayment,"2027-01-30");
assert.equal(defaults.nextPayment,"2027-01-30");
assert.equal(defaults.scheduledEscrow,320);
const draft = (paymentDate: string, extra = {}) => buildLoanPaymentDraft(edited, defaults, "2027-04-01", {paymentDate,...extra});
assert.equal(draft("2027-02-27").escrow,"320");
assert.equal(draft("2027-02-28").escrow,"360");
assert.equal(draft("2027-03-01").escrow,"360");
assert.equal(draft("2027-03-01",{escrow:0}).escrow,"0");
assert.equal(draft("2027-03-01",{escrow:325}).escrow,"325");
assert.equal(draft("2027-03-01").mortgageInsurance,"10");
assert.equal(draft("2025-01-01").escrow,"300");
const rows = projectedAmortizationRows(edited,12,defaults);
assert.deepEqual(rows.slice(0,3).map(r=>r.projectedEscrow),[320,360,360]);
assert.deepEqual(rows.map(r=>r.endingBalance),projectedAmortizationRows(loan,12).map(r=>r.endingBalance));
});

test("escrow changes use inclusive dates, support zero and corrections and reject invalid entries", () => {
  const first = scheduleEscrowChange([], "2028-02-29", "371.45");
  const both = scheduleEscrowChange(first,"2028-04-30","0");
  const corrected = scheduleEscrowChange(both,"2028-02-29","380");
  assert.equal(first[0].amount,371.45);
  assert.equal(corrected.length,2);
  const loan={scheduledEscrow:300,escrowSchedule:corrected};
  assert.deepEqual(["2028-02-28","2028-02-29","2028-04-29","2028-04-30"].map(date=>escrowForDate(loan,date).amount),[300,380,380,0]);
  assert.throws(()=>scheduleEscrowChange([],"2027-02-29","100"));
  for (const value of ["", "-1", "3.333","NaN"]) assert.throws(()=>scheduleEscrowChange([],"2027-02-28",value));
});

test("12 payments retain the original day across short months and leap years", () => {
  for (const year of [2027,2028]) for (const day of [28,29,30,31]) {
    const rows=projectedAmortizationRows({nextPayment:year+"-01-"+day,currentBalance:100000,scheduledPI:500},12);
    assert.deepEqual(rows.map(r=>r.month),Array.from({length:12},(_,i)=>year+"-"+String(i+1).padStart(2,"0")));
    assert.equal(rows[1].paymentDate,year+"-02-"+Math.min(day,year===2028?29:28));
    assert.equal(rows[2].paymentDate,year+"-03-"+day);
    assert.equal(rows[3].paymentDate,year+"-04-"+Math.min(day,30));
  }
  assert.equal(loanMonth("2028-02-29",12),"2029-02-28");
  assert.equal(loanMonth("2026-12-31",1),"2027-01-31");
});
