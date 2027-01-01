import { expenseRecognition, ordinaryExpense, validDay, isCard } from "./expenseTiming.js";

export function statementEvidence(row) {
  return { date: row.date, amount: Number(row.amount), description: String(row.description || "").slice(0, 160) };
}

// Only use accepted matches or a reloaded statement linked by its import ID.
// Bank posting and merchant charge dates can differ, particularly at year-end.
export function statementSuggestion(tx, rows = [], today) {
  if (!ordinaryExpense(tx) || !tx.reconciled || !tx.id ||
      ["paid", "unpaid", "failed"].includes(tx.expenseTiming?.state) ||
      ["failed","initiated"].includes(tx.sourceConfirmation?.status) ||
      /credit card repayment/i.test(tx.paymentMethod || "")) return null;
  const linked = rows.filter(row => row.importedTransactionId === tx.id);
  if (linked.length > 1) return null;
  const candidates = [tx.bankStatementEvidence, ...linked].filter(Boolean);
  if (!candidates.length || candidates.some(row => !validDay(row.date) || row.date > today ||
      row.date !== candidates[0].date || !(row.amount < 0) ||
      Math.round(-row.amount * 100) !== Math.round(Number(tx.amount) * 100) ||
      /\b(pending|scheduled|autopay payment|payment thank you|card repayment|credit card payment)\b/i.test(row.description || ""))) return null;
  const evidence = statementEvidence(candidates[0]);
  return { ...evidence, canPrefill: !isCard(tx) && /^(ach|debit card)$/i.test(tx.paymentMethod || "") };
}

// Only explicitly dated, completed confirmations can suggest a date.
// Never infer a payment from a service period, a bill date or another month's payment.
export function paymentSuggestion(tx, rows, today) {
  const bank = statementSuggestion(tx, rows, today);
  if (!ordinaryExpense(tx) || !tx.id || tx.sourceConfirmation?.status !== "completed" ||
      ["paid","unpaid","failed"].includes(tx.expenseTiming?.state) || /credit card repayment/i.test(tx.paymentMethod || "")) return bank;
  const text = tx.sourceConfirmation.text || "";
  if (!bank && (tx.bankStatementEvidence || rows?.some(row => row.importedTransactionId === tx.id))) return null;
  if (/\b(scheduled|pending|failed|reversed|declined|not paid|repayment)\b/i.test(text)) return null;
  const regex = isCard(tx) ? /\b(?:merchant charge date|charged on)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/gi
    : /\b(?:payment date|paid on|date paid)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/gi;
  const dates = new Set([...text.matchAll(regex)].map(match => {
    if (!match[1].includes("/")) return match[1];
    const [m,d,y] = match[1].split("/");
    return [y,m.padStart(2,"0"),d.padStart(2,"0")].join("-");
  }));
  if (!dates.size) return bank;
  const [date] = dates;
  if (dates.size !== 1 || !validDay(date) || date > today ||
      (bank && bank.date !== date && !isCard(tx))) return null;
  return { date, confirmation: true, description: isCard(tx) ? "Merchant charge date" : "Payment date", canPrefill: true };
}

export function groupPaymentHistory(rows) {
  const groups = new Map();
  for (const row of rows) {
    const vendor = row.tx.vendor?.trim() || "Vendor unspecified";
    const month = row.tx.date.slice(0,7);
    const key = JSON.stringify([row.tx.propertyId, vendor.toLowerCase(), month]);
    if (!groups.has(key)) groups.set(key, { key, vendor, month, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].sort((a,b) => a.vendor.localeCompare(b.vendor) || a.month.localeCompare(b.month));
}

export function historyQueue(transactions, { propertyFilter, todayIso, escrowDisbursements, bankRows }) {
  const byId = new Map();
  for (const row of bankRows || []) {
    if (!row.importedTransactionId) continue;
    if (!byId.has(row.importedTransactionId)) byId.set(row.importedTransactionId, []);
    byId.get(row.importedTransactionId).push(row);
  }
  return transactions.flatMap(tx => {
    if (tx.status === "voided" || !ordinaryExpense(tx) ||
        (propertyFilter !== "all" && tx.propertyId !== propertyFilter)) return [];
    const { date, reason } = expenseRecognition(tx, todayIso, escrowDisbursements);
    if (date || reason === "Unpaid") return [];
    return [{ tx, suggestion: paymentSuggestion(tx, byId.get(tx.id), todayIso), reason }];
  }).sort((a,b) => String(a.tx.date).localeCompare(String(b.tx.date)));
}

// Keep historical computed values separate from amounts entered from a filed return.
export function captureTaxVersion(summary, scope, note, savedAt) {
  const lines = summary.computedFiledRows.map(({ field, label, computedAmount, filedAmount, note }) =>
    ({ field, label, computedAmount, filedAmount, note }));
  const payments = Object.values(summary.details).flat().filter(row => row.sourceType === "transaction" &&
    row.source && ordinaryExpense(row.source)).map(row => ({ id: row.source.id, date: row.date,
      line: row.lineKey, amount: row.deductibleAmount, label: row.source.description || row.source.category }));
  return { scope, savedAt, note: note.trim(), lines, payments, pending: summary.timing?.pending || 0,
    totalExpenses: summary.totalExpenses, net: summary.netRentalIncomeLoss };
}

export function compareTaxVersion(saved, current) {
  const lineChanges = saved.lines.flatMap(old => {
    const now = current.lines.find(row => row.field === old.field);
    return now && (old.computedAmount !== now.computedAmount || old.filedAmount !== now.filedAmount ||
      old.note !== now.note) ? [{ old, now }] : [];
  });
  const previous = new Map(saved.payments.map(row => [row.id, row]));
  const latest = new Map(current.payments.map(row => [row.id, row]));
  const paymentChanges = [...new Set([...previous.keys(), ...latest.keys()])].flatMap(id => {
    const old = previous.get(id), now = latest.get(id);
    return old && now && old.date === now.date && old.amount === now.amount && old.line === now.line
      ? [] : [{ id, old, now }];
  });
  return { lineChanges, paymentChanges };
}
