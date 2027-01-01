import { cashRows, timingReview } from "../../domain/expenseTiming.js";
import { buildTenantLedgerSummary } from "../../domain/tenantLedger.ts";
import { escrowEvidence } from "../../domain/escrowEvidence.js";
import { loanIdsMatch } from "../../domain/loans.ts";
import { groupByLabel, supportStatusForTaxDetail } from "./taxPresentation.js";

const TAX_LINE_DEFS = [
  { key: "rentalIncome", line: "3", label: "Rents received", type: "income" },
  { key: "otherIncome", line: "4", label: "Royalties / other income", type: "income" },
  { key: "advertising", line: "5", label: "Advertising", type: "expense" },
  { key: "travel", line: "6", label: "Auto and travel", type: "expense" },
  { key: "cleaningMaintenance", line: "7", label: "Cleaning and maintenance", type: "expense" },
  { key: "commissions", line: "8", label: "Commissions", type: "expense" },
  { key: "insurance", line: "9", label: "Insurance", type: "expense" },
  { key: "legalProfessional", line: "10", label: "Legal and other professional fees", type: "expense" },
  { key: "managementFees", line: "11", label: "Management fees", type: "expense" },
  { key: "mortgageInterest", line: "12", label: "Mortgage interest paid to banks, etc.", type: "expense" },
  { key: "otherInterest", line: "13", label: "Other interest", type: "expense" },
  { key: "repairs", line: "14", label: "Repairs", type: "expense" },
  { key: "supplies", line: "15", label: "Supplies", type: "expense" },
  { key: "taxes", line: "16", label: "Taxes", type: "expense" },
  { key: "utilities", line: "17", label: "Utilities", type: "expense" },
  { key: "depreciation", line: "18", label: "Depreciation expense or depletion", type: "expense" },
  { key: "otherExpenses", line: "19", label: "Other", type: "expense" },
];

const FIELD_BY_LINE = {
  rentalIncome: "rentalIncome",
  otherIncome: "otherIncome",
  advertising: "otherExpenses",
  cleaningMaintenance: "cleaningMaintenance",
  commissions: "otherExpenses",
  repairs: "repairs",
  supplies: "supplies",
  utilities: "utilities",
  insurance: "insurance",
  taxes: "propertyTaxes",
  mortgageInterest: "mortgageInterest",
  legalProfessional: "otherExpenses",
  managementFees: "otherExpenses",
  travel: "otherExpenses",
  otherInterest: "otherExpenses",
  otherExpenses: "otherExpenses",
  depreciation: "depreciation",
};

function money(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasMoneyOverride(value) {
  if (value === "" || value == null) return false;
  return Number.isFinite(Number(value));
}

function selectedYear(yearFilter) {
  return String(yearFilter || new Date().getFullYear());
}

function matchesScope(item, propertyFilter = "all") {
  return !propertyFilter || propertyFilter === "all" || item?.propertyId === propertyFilter;
}

function singleScopedPropertyId(...sourceGroups) {
  const propertyIds = new Set();
  sourceGroups.flat().forEach((item) => {
    if (item?.propertyId) propertyIds.add(item.propertyId);
  });
  return propertyIds.size === 1 ? Array.from(propertyIds)[0] : "";
}

function linkedDocumentCount(sourceId, documents = [], field = "transactionId") {
  return documents.filter((document) =>
    document[field] === sourceId ||
    (Array.isArray(document.relatedTransactionIds) && document.relatedTransactionIds.includes(sourceId))
  ).length;
}

export function incomeLineForTransaction(transaction) {
  const text = [transaction.category, transaction.description, transaction.notes].join(" ").toLowerCase();
  if (text.includes("fee") || text.includes("deposit") || text.includes("late")) return "otherIncome";
  return "rentalIncome";
}

function expenseLineForTransaction(transaction) {
  const category = String(transaction.category || "");
  if (category === "Advertising") return "advertising";
  if (category === "Commissions") return "commissions";
  if (category === "Cleaning and maintenance") return "cleaningMaintenance";
  if (category === "Repairs") return "repairs";
  if (category === "Supplies") return "supplies";
  if (category === "Utilities") return "utilities";
  if (category === "Insurance") return "insurance";
  if (category === "Taxes") return "taxes";
  if (category === "Legal and other professional fees") return "legalProfessional";
  if (category === "Management fees") return "managementFees";
  if (category === "Auto and travel") return "travel";
  if (category === "Other interest") return "otherInterest";
  return "otherExpenses";
}

function transactionDetailDescription(transaction, fallback = "Expense") {
  const description = transaction.description || transaction.category || fallback;
  if (transaction.category !== "Auto and travel") return description;
  const miles = money(transaction.mileageMiles);
  const rate = money(transaction.mileageRate);
  if (miles <= 0 || rate <= 0) return description;
  return `${description} (${miles} miles x $${rate.toFixed(3)}/mi)`;
}

function createDetail({ lineKey, sourceType, source, description, propertyId, unit = "Shared", originalAmount, deductibleAmount, documentCount = 0, reviewStatus = "reviewed", actionTarget, supportSubtype = "" }) {
  return {
    id: `${lineKey}-${sourceType}-${source?.id || description}`,
    lineKey,
    date: source?.date || source?.paymentDate || source?.placedInService || "",
    sourceType,
    supportSubtype,
    description,
    propertyId,
    unit,
    originalAmount: money(originalAmount),
    deductibleAmount: money(deductibleAmount),
    documentCount,
    reviewStatus,
    actionTarget,
    source: source?.ledgerSource || source,
  };
}

function clampPct(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 1;
  return Math.max(0, Math.min(1, parsed));
}

function weightedLoanPaymentRentalUsePct(payments = [], getRentalUsePct, amountSelector = () => 1) {
  if (typeof getRentalUsePct !== "function") return 1;
  let weightedTotal = 0;
  let weightTotal = 0;
  payments.forEach((payment) => {
    const weight = Math.max(0, money(amountSelector(payment)));
    if (weight <= 0) return;
    weightedTotal += clampPct(getRentalUsePct(payment)) * weight;
    weightTotal += weight;
  });
  if (weightTotal <= 0) return 1;
  return weightedTotal / weightTotal;
}

export function compareFiledAmounts(computed = {}, filedAmounts = {}, tolerance = 5) {
  return Object.entries(filedAmounts || {})
    .filter(([field, value]) => field !== "scheduleENet" && value !== "" && value != null && Number.isFinite(Number(value)))
    .map(([field, value]) => {
      const computedField = field === "taxes" ? "propertyTaxes" : field;
      const computedAmount = money(computed[computedField]);
      const filedAmount = money(value);
      const difference = filedAmount - computedAmount;
      const material = Math.abs(difference) > Math.max(tolerance, Math.abs(computedAmount) * 0.01);
      return { field, computedField, computedAmount, filedAmount, difference, material };
    })
    .filter((row) => row.material);
}

export function buildComputedFiledRows(computed = {}, filedAmounts = {}, overrideNotes = {}) {
  const labels = {
    rentalIncome: "Rental income",
    otherIncome: "Other income / fees",
    mortgageInterest: "Mortgage interest",
    propertyTaxes: "Property taxes",
    insurance: "Insurance",
    depreciation: "Depreciation",
    advertising: "Advertising",
    commissions: "Commissions",
    legalProfessional: "Legal and other professional fees",
    managementFees: "Management fees",
    otherInterest: "Other interest",
    repairs: "Repairs",
    utilities: "Utilities",
    supplies: "Supplies",
    cleaningMaintenance: "Cleaning and maintenance",
    otherExpenses: "Other expenses",
  };
  return Object.entries(labels).map(([field, label]) => {
    const filedField = field === "propertyTaxes" && filedAmounts?.taxes != null ? "taxes" : field;
    const noteField = field === "propertyTaxes" && overrideNotes?.taxes ? "taxes" : field;
    const hasFiledAmount = filedAmounts?.[filedField] !== "" && filedAmounts?.[filedField] != null;
    const computedAmount = money(computed[field]);
    const filedAmount = hasFiledAmount ? money(filedAmounts[filedField]) : null;
    const difference = hasFiledAmount ? filedAmount - computedAmount : 0;
    const material = hasFiledAmount && Math.abs(difference) > Math.max(5, Math.abs(computedAmount) * 0.01);
    const note = String(overrideNotes?.[noteField] || "");
    return {
      field,
      filedField,
      label,
      computedAmount,
      filedAmount,
      difference,
      note,
      status: !hasFiledAmount || !material ? "match" : note.trim() ? "difference" : "needs_note",
    };
  });
}

export function buildTaxSummaryTieOut({ taxSnapshot = {}, taxReportingSummary = {} } = {}) {
  const rows = [
    {
      key: "grossRent",
      label: "Income",
      legacyAmount: money(taxSnapshot.metrics?.grossRent),
      sourceAmount: money(taxReportingSummary.totalIncome),
      helperText: "Legacy snapshot gross rent compared to Schedule E-style rental plus fee income.",
      comparable: true,
    },
    {
      key: "opExp",
      label: "Operating expenses",
      legacyAmount: money(taxSnapshot.metrics?.opExp),
      sourceAmount: TAX_LINE_DEFS
        .filter((line) => line.type === "expense" && !["mortgageInterest", "depreciation"].includes(line.key))
        .reduce((sum, line) => sum + money(taxReportingSummary.totals?.[line.key]), 0) - money(taxReportingSummary.totals?.pmi),
      helperText: "Legacy snapshot operating expenses compared to Schedule E-style expense lines excluding loan interest, PMI, and depreciation.",
      comparable: true,
    },
    {
      key: "deductibleLoanInterest",
      label: "Mortgage interest",
      legacyAmount: money(taxSnapshot.metrics?.deductibleLoanInterest),
      sourceAmount: money(taxReportingSummary.totals?.mortgageInterest),
      helperText: "Legacy snapshot loan interest compared to Schedule E-style loan review interest.",
      comparable: true,
    },
    {
      key: "depreciation",
      label: "Depreciation",
      legacyAmount: money(taxSnapshot.metrics?.depreciation),
      sourceAmount: money(taxReportingSummary.totals?.depreciation),
      helperText: "Legacy snapshot depreciation compared to asset-sourced Schedule E-style depreciation.",
      comparable: true,
    },
    {
      key: "scheduleE",
      label: "Net rental income/loss",
      legacyAmount: money(taxSnapshot.metrics?.scheduleE),
      sourceAmount: money(taxReportingSummary.netRentalIncomeLoss),
      helperText: "These totals may use different grouping rules.",
      comparable: false,
    },
  ];

  return rows.map((row) => {
    const difference = row.sourceAmount - row.legacyAmount;
    const material = row.comparable && Math.abs(difference) > Math.max(5, Math.abs(row.legacyAmount) * 0.01);
    return { ...row, difference, material };
  });
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replaceAll("\"", "\"\"")}"`;
}

export function buildTaxLineDetailsCsvRows(taxReportingSummary = {}) {
  const headers = [
    "Tax line",
    "Date",
    "Source type",
    "Description",
    "Property",
    "Unit",
    "Original amount",
    "Deductible/rental amount",
    "Document count",
    "Review status",
    "Source id",
  ];
  const labelsByKey = Object.fromEntries((taxReportingSummary.lineDefs || TAX_LINE_DEFS).map((line) => [line.key, line.label]));
  const rows = Object.entries(taxReportingSummary.details || {}).flatMap(([lineKey, details]) =>
    (details || []).map((detail) => [
      labelsByKey[lineKey] || lineKey,
      detail.date || "",
      detail.sourceType || "",
      detail.description || "",
      detail.propertyId || "",
      detail.unit || "",
      money(detail.originalAmount).toFixed(2),
      roundedMoney(detail.deductibleAmount).toFixed(2),
      String(detail.documentCount || 0),
      detail.reviewStatus || "",
      detail.source?.id || "",
    ]),
  );
  // Reconcile independently rounded detail display to each rounded line.
  // This is export metadata only and never a ledger transaction.
  for (const [key, amounts] of Object.entries(taxReportingSummary.propertyAmounts || {})) {
    for (const [id, amount] of Object.entries(amounts)) {
      const shown = taxReportingSummary.details[key].filter(row => (row.propertyId || "all") === id)
        .reduce((sum, row) => sum + roundedMoney(row.deductibleAmount), 0);
      const delta = roundedMoney(amount - shown);
      if (delta) rows.push([labelsByKey[key], "", "rounding", "Display rounding only", id, "", "", delta.toFixed(2), "", "", ""]);
    }
  }
  return [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n");
}

// A charge is a balance, not a second receipt. Follow the same FIFO applications
// as the ledger, including advances from before the selected reporting year.
export function tenantPostingWarnings({ tenantLedgerEntries = [], leases = [], transactions = [], yearFilter, propertyFilter = "all" }) {
  const year = selectedYear(yearFilter);
  const income = transactions.filter(t => t.type === "Income" && !t.voidedAt && !["void", "voided", "deleted"].includes(t.status));
  const groups = new Map();
  for (const entry of tenantLedgerEntries) {
    if (entry.voidedAt) continue;
    const key = entry.leaseId || "orphan-" + entry.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const warnings = [];
  for (const [leaseId, rows] of groups) {
    const lease = leases.find(l => l.id === leaseId);
    const posted = new Set();
    const paymentIds = new Set(rows.filter(row => row.kind === "payment").map(row => row.id));
    const covered = new Map();
    for (const row of rows) {
      const propertyId = row.propertyId || lease?.propertyId;
      const links = income.filter(t => (!propertyId || t.propertyId === propertyId) &&
        ((row.transactionId && t.id === row.transactionId) || (row.id && t.tenantLedgerEntryId === row.id)));
      // When both sides name the same receipt, count its FIFO application only.
      if (row.kind === "charge" && row.transactionId && rows.some(r => r.kind === "payment" && r.transactionId === row.transactionId)) continue;
      if (links.length === 1 && (!row.amount || Math.abs(Number(links[0].amount) - Number(row.amount)) < 0.005) &&
          (!row.transactionId || links[0].id === row.transactionId) &&
          (!links[0].tenantLedgerEntryId || links[0].tenantLedgerEntryId === row.id) &&
          tenantLedgerEntries.filter(r => !r.voidedAt && r.kind === row.kind && r.transactionId && r.transactionId === links[0].id).length <= 1) posted.add(row.id);
    }
    buildTenantLedgerSummary(rows, (charge, credit, amount) => {
      if (posted.has(credit) && paymentIds.has(credit))
        covered.set(charge, (covered.get(charge) || 0) + amount);
    });
    for (const row of rows) {
      const propertyId = row.propertyId || lease?.propertyId;
      if (!String(row.date || "").startsWith(year) || !matchesScope({propertyId}, propertyFilter) || posted.has(row.id)) continue;
      const treatment = String(row.accountingTreatment || "");
      if (treatment.startsWith("security_deposit_")) continue;
      const charge = row.kind === "charge" && !row.leaseExtensionId &&
        (treatment.includes("income") || /\b(?:rent|fees?|cleaning|pet|late)\b/i.test(row.memo || ""));
      const payment = row.kind === "payment" && treatment.includes("income");
      if (!charge && !payment) continue;
      const applied = covered.get(row.id) || 0;
      if (charge && applied > 0 && applied >= Number(row.amount) - 0.005) continue;
      warnings.push({ key: "tenant_ledger_unposted_income", label: "Tenant income posting needs verification",
        targetView: "leaseHistory", sourceId: row.id, leaseId: row.leaseId, propertyId,
        recordLabel: [lease?.unit && "Unit " + lease.unit, row.date, row.memo || row.kind, "$" + Number(row.amount || 0).toFixed(2)].filter(Boolean).join(" | "),
        helperText: payment ? "Check the payment link to an active income transaction." :
          "Linked payments cover $" + applied.toFixed(2) + " of this charge. Check for advances, credits or unpaid balances before posting anything." });
    }
  }
  return warnings;
}

export function getTaxDoubleCountingWarnings(args = {}) {
  const {
    transactions = [],
    loans = [],
    yearFilter,
    propertyFilter = "all",
  } = args;
  const year = selectedYear(yearFilter);
  const scopedExpenseTransactions = transactions
    .filter((transaction) => transaction.type === "Expense" && String(transaction.date || "").startsWith(year) && matchesScope(transaction, propertyFilter));
  const warnings = [];

  loans.filter((loan) => matchesScope(loan, propertyFilter)).forEach((loan) => {
    const review = (loan.yearEndReviews || []).find((item) => String(item.year) === year) || {};
    if (money(review.escrowPropertyTaxPaid) > 0 && scopedExpenseTransactions.some((transaction) => transaction.propertyId === loan.propertyId && transaction.category === "Taxes")) {
      warnings.push({ key: "escrow_tax_possible_duplicate", label: "Escrow tax allocation may duplicate a Taxes transaction", targetView: "loans", sourceId: loan.id });
    }
    if (money(review.escrowInsurancePaid) > 0 && scopedExpenseTransactions.some((transaction) => transaction.propertyId === loan.propertyId && transaction.category === "Insurance")) {
      warnings.push({ key: "escrow_insurance_possible_duplicate", label: "Escrow insurance allocation may duplicate an Insurance transaction", targetView: "loans", sourceId: loan.id });
    }
    if (hasMoneyOverride(review.deductibleInterestOverride)) {
      warnings.push({ key: "mortgage_interest_override_active", label: "Mortgage interest override is used instead of computed loan payment interest", targetView: "loans", sourceId: loan.id });
    }
  });

  warnings.push(...tenantPostingWarnings(args));

  return warnings.filter((warning, index, list) => list.findIndex((candidate) => candidate.key === warning.key && candidate.sourceId === warning.sourceId) === index);
}

export function getTaxCenterReadinessLabel(taxReadinessSummary = {}) {
  if (taxReadinessSummary.status === "ready") {
    return { key: "ready", label: "Reviewed source records", helperText: "Source records are ready for Tax Center review." };
  }
  return { key: "preliminary", label: "Preliminary", helperText: "Source records still need cleanup. Review the items below before relying on tax totals." };
}

export function buildTaxLineDetails(args = {}) {
  if (args.expenseBasis !== "ledger") {
    args = { ...args, transactions: cashRows(args.transactions || [], args.todayIso, args.escrowDisbursements) };
  }
  const {
    transactions = [],
    loanPayments = [],
    loans = [],
    assets = [],
    documents = [],
    yearFilter,
    propertyFilter = "all",
    effectiveTransactionDeductibleAmount,
    effectiveLoanPaymentDeductibleInterest,
    effectiveLoanPaymentRentalUsePct,
    assetDepreciationForYear,
    escrowEstimateSupport = {},
  } = args;
  const year = selectedYear(yearFilter);
  const details = Object.fromEntries(TAX_LINE_DEFS.map((line) => [line.key, []]));

  transactions
    .filter((transaction) => String(transaction.date || "").startsWith(year))
    .filter((transaction) => matchesScope(transaction, propertyFilter))
    .forEach((transaction) => {
      if (transaction.type === "Income") {
        const lineKey = incomeLineForTransaction(transaction);
        details[lineKey].push(createDetail({
          lineKey,
          sourceType: "transaction",
          source: transaction,
          description: transaction.description || transaction.category || "Income",
          propertyId: transaction.propertyId,
          unit: transaction.unit,
          originalAmount: transaction.amount,
          deductibleAmount: transaction.amount,
          documentCount: linkedDocumentCount(transaction.id, documents),
          reviewStatus: transaction.taxChecked ? "reviewed" : "open",
          actionTarget: "ledger",
        }));
        return;
      }

      if (transaction.type !== "Expense" || transaction.capitalImprovement) return;
      const lineKey = expenseLineForTransaction(transaction);
      const deductibleAmount = effectiveTransactionDeductibleAmount?.(transaction.ledgerSource || transaction) ?? transaction.deductibleAmount ?? transaction.amount;
      details[lineKey].push(createDetail({
        lineKey,
        sourceType: "transaction",
        source: transaction,
        description: transactionDetailDescription(transaction, "Expense"),
        propertyId: transaction.propertyId,
        unit: transaction.unit,
        originalAmount: transaction.amount,
        deductibleAmount,
        documentCount: linkedDocumentCount(transaction.id, documents),
        reviewStatus: transaction.taxChecked ? "reviewed" : "open",
        actionTarget: "ledger",
      }));
    });

  loans
    .filter((loan) => matchesScope(loan, propertyFilter))
    .forEach((loan) => {
      const review = (loan.yearEndReviews || []).find((item) => String(item.year) === year) || {};
      const paymentsForLoan = loanPayments.filter((payment) => loanIdsMatch(payment.loanId, loan.id) && String(payment.paymentDate || "").startsWith(year));
      const recordedInterest = paymentsForLoan.reduce((sum, payment) => sum + money(payment.interest), 0);
      const deductibleInterest = hasMoneyOverride(review.deductibleInterestOverride)
        ? money(review.deductibleInterestOverride)
        : paymentsForLoan.reduce((sum, payment) => sum + money(effectiveLoanPaymentDeductibleInterest?.(payment) ?? payment.deductibleInterest), 0);
      const pmi = hasMoneyOverride(review.pmiOverride)
        ? money(review.pmiOverride)
        : paymentsForLoan.reduce((sum, payment) => sum + money(payment.mortgageInsurance) * clampPct(effectiveLoanPaymentRentalUsePct?.(payment) ?? 1), 0);
      const escrowTotal = paymentsForLoan.reduce((sum, payment) => sum + money(payment.escrow), 0);
      const escrowRentalUsePct = weightedLoanPaymentRentalUsePct(
        paymentsForLoan,
        effectiveLoanPaymentRentalUsePct,
        (payment) => payment.escrow,
      );
      if (recordedInterest > 0 || deductibleInterest > 0 || hasMoneyOverride(review.form1098Interest)) {
        details.mortgageInterest.push(createDetail({
          lineKey: "mortgageInterest",
          sourceType: hasMoneyOverride(review.deductibleInterestOverride) ? "override" : "loan",
          source: loan,
          description: `${loan.lender} deductible interest`,
          propertyId: loan.propertyId,
          originalAmount: recordedInterest,
          deductibleAmount: deductibleInterest,
          documentCount: documents.filter((document) => document.propertyId === loan.propertyId && /1098|mortgage|loan/i.test([document.name, document.type, document.extractedText].join(" "))).length,
          reviewStatus: review.reviewed ? "reviewed" : "open",
          actionTarget: "loans",
        }));
      }
      if (pmi > 0) {
        details.insurance.push(createDetail({
          lineKey: "insurance",
          sourceType: "loan",
          source: loan,
          description: `${loan.lender} PMI / mortgage insurance`,
          propertyId: loan.propertyId,
          originalAmount: pmi,
          deductibleAmount: pmi,
          reviewStatus: review.reviewed ? "reviewed" : "open",
          actionTarget: "loans",
          supportSubtype: "pmi",
        }));
      }
      const taxEvidence = escrowEvidence(loan, year, "Taxes", args);
      const insuranceEvidence = escrowEvidence(loan, year, "Insurance", args);
      for (const [rows, evidence] of [[details.taxes, taxEvidence], [details.insurance, insuranceEvidence]]) {
        for (const row of rows) {
          if (row.sourceType === "transaction" && evidence.transactionIds.includes(row.source.id)) row.supportSubtype = "escrow_payout";
        }
      }
      if (money(review.escrowPropertyTaxPaid) > 0 && !taxEvidence.posted) {
        details.taxes.push(createDetail({
          lineKey: "taxes",
          sourceType: "loan_review",
          source: loan,
          description: `${loan.lender} reviewed escrow property tax`,
          propertyId: loan.propertyId,
          originalAmount: escrowTotal,
          deductibleAmount: money(review.escrowPropertyTaxPaid) * escrowRentalUsePct,
          reviewStatus: review.reviewed ? "reviewed" : "open",
          actionTarget: "loans",
        }));
      }
      if (money(review.escrowInsurancePaid) > 0 && !insuranceEvidence.posted) {
        details.insurance.push(createDetail({
          lineKey: "insurance",
          sourceType: "loan_review",
          source: loan,
          description: `${loan.lender} reviewed escrow insurance`,
          propertyId: loan.propertyId,
          originalAmount: escrowTotal,
          deductibleAmount: money(review.escrowInsurancePaid) * escrowRentalUsePct,
          reviewStatus: review.reviewed ? "reviewed" : "open",
          actionTarget: "loans",
        }));
      }
    });

  const escrowEstimateRentalUsePct = weightedLoanPaymentRentalUsePct(
    loans
      .filter((loan) => matchesScope(loan, propertyFilter))
      .flatMap((loan) => loanPayments.filter((payment) => loanIdsMatch(payment.loanId, loan.id) && String(payment.paymentDate || "").startsWith(year))),
    effectiveLoanPaymentRentalUsePct,
    (payment) => payment.escrow,
  );
  const escrowEstimatePropertyId = propertyFilter === "all"
    ? singleScopedPropertyId(
        loans.filter((loan) => matchesScope(loan, propertyFilter)),
        transactions.filter((transaction) => String(transaction.date || "").startsWith(year) && matchesScope(transaction, propertyFilter)),
        assets.filter((asset) => matchesScope(asset, propertyFilter)),
      ) || "all"
    : propertyFilter;

  const estimateGroups = args.escrowByProperty || [{ ...escrowEstimateSupport, propertyId: escrowEstimatePropertyId }];
  for (const group of estimateGroups) {
    const estimatePropertyId = group.propertyId;
    if (propertyFilter !== "all" && estimatePropertyId !== propertyFilter) continue;
    for (const lineKey of ["taxes", "insurance"]) {
      const support = group[lineKey];
      const description = lineKey === "taxes" ? "Provisional escrow-derived property tax estimate" : "Provisional escrow-derived insurance estimate";
      const estimatedAmount = money(support?.estimatedAmount) * (support?.rentalUseApplied ? 1 : escrowEstimateRentalUsePct);
      if (!support?.estimatedFromEscrow || estimatedAmount <= 0) continue;
      if (details[lineKey].some(row => row.supportSubtype !== "pmi" &&
        (row.propertyId === estimatePropertyId || estimatePropertyId === "all"))) continue;
      details[lineKey].push(createDetail({
        lineKey,
        sourceType: "escrow_estimate",
        source: { id: `${lineKey}-escrow-estimate-${estimatePropertyId}`, date: year ? `${year}-12-31` : "" },
        description,
        propertyId: estimatePropertyId,
        originalAmount: estimatedAmount,
        deductibleAmount: estimatedAmount,
        documentCount: 0,
        reviewStatus: "open",
        actionTarget: "loans",
      }));
    }
  }

  assets
    .filter((asset) => matchesScope(asset, propertyFilter))
    .forEach((asset) => {
      const depreciation = assetDepreciationForYear?.(asset, Number(year)) ?? 0;
      if (depreciation <= 0) return;
      details.depreciation.push(createDetail({
        lineKey: "depreciation",
        sourceType: "asset",
        source: asset,
        description: asset.description || "Asset depreciation",
        propertyId: asset.propertyId,
        unit: asset.unit,
        originalAmount: asset.basis || asset.cost,
        deductibleAmount: depreciation,
        documentCount: Array.isArray(asset.sourceDocumentIds) ? asset.sourceDocumentIds.length : 0,
        reviewStatus: asset.assetReviewChecked ? "reviewed" : "open",
        actionTarget: "assets",
      }));
    });

  return details;
}

// Round once per property and line. Shared allocations can have fractional cents.
export function roundedMoney(value) {
  const amount = money(value);
  return Math.sign(amount) * Math.round(Math.abs(amount) * 100 + Number.EPSILON * Math.abs(amount) * 100) / 100;
}

export function buildTaxSummary(args = {}) {
  const details = buildTaxLineDetails(args);
  const propertyAmounts = {};
  const totals = {};
  for (const { key } of TAX_LINE_DEFS) {
    const amounts = new Map();
    for (const row of details[key]) {
      const id = row.propertyId || "all";
      amounts.set(id, (amounts.get(id) || 0) + money(row.deductibleAmount));
    }
    propertyAmounts[key] = Object.fromEntries([...amounts].map(([id, amount]) => [id, roundedMoney(amount)]));
    totals[key] = roundedMoney(Object.values(propertyAmounts[key]).reduce((sum, amount) => sum + amount, 0));
  }
  totals.pmi = (details.insurance || [])
    .filter((row) => row.supportSubtype === "pmi")
    .reduce((sum, row) => sum + money(row.deductibleAmount), 0);
  const totalIncome = totals.rentalIncome + totals.otherIncome;
  const totalExpenses = TAX_LINE_DEFS
    .filter((line) => line.type === "expense")
    .reduce((sum, line) => sum + money(totals[line.key]), 0);
  const computed = {
    rentalIncome: totals.rentalIncome,
    otherIncome: totals.otherIncome,
    mortgageInterest: totals.mortgageInterest,
    propertyTaxes: totals.taxes,
    insurance: totals.insurance,
    depreciation: totals.depreciation,
    advertising: totals.advertising,
    commissions: totals.commissions,
    legalProfessional: totals.legalProfessional,
    managementFees: totals.managementFees,
    otherInterest: totals.otherInterest,
    repairs: totals.repairs,
    utilities: totals.utilities,
    supplies: totals.supplies,
    cleaningMaintenance: totals.cleaningMaintenance,
    otherExpenses: totals.otherExpenses + totals.travel,
  };
  const overrideNotes = args.filedAmounts?.overrideNotes || {};

  const timing = args.expenseBasis === "ledger" ? null : timingReview(args.transactions || [], args);
  const doubleCountingWarnings = getTaxDoubleCountingWarnings(timing ? {
    ...args, transactions: cashRows(args.transactions || [], args.todayIso, args.escrowDisbursements),
  } : args);
  for (const item of timing?.items || []) {
    if (!item.pending) continue;
    doubleCountingWarnings.push({
      key: "expense_timing", label: "Verify payment dates before filing", sourceId: item.id, targetView: "ledger",
      recordLabel: [item.bill, item.label, item.statement && "Statement " + item.statement, item.scheduled && "Scheduled " + item.scheduled].filter(Boolean).join(" | "),
      helperText: item.reason + ". Excluded from cash-basis expenses until resolved.",
    });
  }
  const ready = args.taxReadinessSummary?.status === "ready" && !doubleCountingWarnings.length;
  return {
    readiness: getTaxCenterReadinessLabel(ready ? args.taxReadinessSummary : {}),
    lineDefs: TAX_LINE_DEFS,
    propertyAmounts,
    details,
    totals,
    totalIncome: roundedMoney(totalIncome),
    totalExpenses: roundedMoney(totalExpenses),
    netRentalIncomeLoss: Math.round((totalIncome - totalExpenses) * 100) / 100,
    filedDifferences: compareFiledAmounts(computed, args.filedAmounts || {}),
    computedFiledRows: buildComputedFiledRows(computed, args.filedAmounts || {}, overrideNotes),
    timing,
    doubleCountingWarnings,
    status: ready ? "reviewed" : "preliminary",
  };
}

export function buildTaxPacketSummary(args = {}) {
  const summary = buildTaxSummary(args);
  const escrowAmount = rows => roundedMoney(rows
    .filter(row => row.sourceType === "loan_review" || row.supportSubtype === "escrow_payout")
    .reduce((sum, row) => sum + row.deductibleAmount, 0));
  const stripDetailSource = (detail) => {
    const { source, ...safeDetail } = detail;
    return { ...safeDetail, sourceId: source?.id || "" };
  };
  const openItems = (args.taxReadinessSummary?.sections || [])
    .filter((section) => Number(section.reviewCount || 0) > 0)
    .map((section) => ({
      key: section.key,
      records: section.records || [],
      label: section.label,
      reviewCount: section.reviewCount,
      helperText: section.helperText,
      targetView: section.targetView,
    }));
  const allDetails = Object.values(summary.details).flat();
  const expenseSupportGaps = allDetails.filter((detail) =>
    detail.sourceType === "transaction" &&
    detail.source?.type === "Expense" &&
    detail.documentCount === 0
  );
  const loanDocumentGaps = allDetails.filter((detail) =>
    ["loan", "loan_review", "override"].includes(detail.sourceType) &&
    detail.documentCount === 0
  );
  const assetSourceGaps = allDetails.filter((detail) =>
    detail.sourceType === "asset" &&
    detail.documentCount === 0
  );
  const rentIncomeSupportWarnings = allDetails.filter((detail) =>
    ["rentalIncome", "otherIncome"].includes(detail.lineKey) &&
    supportStatusForTaxDetail(detail).key === "income_support_missing"
  );
  const missingSupport = [
    ...expenseSupportGaps,
    ...loanDocumentGaps,
    ...assetSourceGaps,
  ];
  const loanDocumentRows = allDetails.filter((detail) => detail.lineKey === "mortgageInterest" && detail.documentCount > 0);
  const groupedOpenItems = groupByLabel([
    ...openItems,
    ...summary.doubleCountingWarnings.map((warning) => ({
      ...warning,
      label: warning.label,
      reviewCount: 1,
      helperText: warning.helperText || "Review source records before relying on packet totals.",
      targetView: warning.targetView,
    })),
  ]);

  return {
    readiness: summary.readiness,
    scheduleSummary: {
      ...summary,
      details: Object.fromEntries(Object.entries(summary.details).map(([key, rows]) => [key, rows.map(stripDetailSource)])),
    },
    filedDifferences: summary.filedDifferences,
    depreciationSummary: {
      total: summary.totals.depreciation,
      assets: summary.details.depreciation.map(stripDetailSource),
    },
    loanSummary: {
      mortgageInterest: summary.totals.mortgageInterest,
      pmi: summary.totals.pmi,
      reviewedEscrowTaxes: escrowAmount(summary.details.taxes),
      reviewedEscrowInsurance: escrowAmount(summary.details.insurance),
    },
    documentChecklist: {
      linkedDocumentCount: allDetails.reduce((sum, detail) => sum + Number(detail.documentCount || 0), 0),
      missingSupportCount: missingSupport.length,
      missingSupport: missingSupport.map(stripDetailSource),
      expenseSupportGaps: expenseSupportGaps.map(stripDetailSource),
      loanDocumentGaps: loanDocumentGaps.map(stripDetailSource),
      assetSourceGaps: assetSourceGaps.map(stripDetailSource),
      rentIncomeSupportWarnings: rentIncomeSupportWarnings.map(stripDetailSource),
      loanDocumentCount: loanDocumentRows.reduce((sum, detail) => sum + Number(detail.documentCount || 0), 0),
    },
    openItems: groupedOpenItems,
  };
}
