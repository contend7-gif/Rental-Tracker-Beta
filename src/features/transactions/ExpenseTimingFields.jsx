import { paymentSuggestion } from "../../domain/paymentReview.js";
import { useState } from "react";
import { expenseRecognition, isCard, timingError } from "../../domain/expenseTiming.js";

const methods = ["ACH", "Credit card", "Debit card", "Check", "Cash", "Other"];
const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm";

export function ExpenseTimingFields({ form, setForm, todayIso, editing, markEdited, transferCategory }) {
  const timing = form.expenseTiming || { state: "unknown", originalDateUnclassified: Boolean(editing) };
  const row = { ...form, capitalImprovement: false, expenseTiming: timing };
  const error = timingError(row, todayIso);
  const { date } = expenseRecognition(row, todayIso);
  function update(patch) {
    markEdited();
    setForm(prev => ({ ...prev, expenseTiming: { ...timing, ...patch } }));
  }
  return <fieldset className="mt-3 rounded-lg border bg-slate-50 p-3 text-xs">
    <legend className="px-1 text-sm font-semibold">Payment timing</legend>
    {editing && timing.originalDateUnclassified && <p className="mb-2 text-amber-800">Original ledger date retained. Check the bill and payment evidence before assigning a payment year.</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Payment method<select className={input} value={form.paymentMethod || ""} onChange={e => { markEdited(); setForm({ ...form, paymentMethod: e.target.value,
        expenseTiming: timing.state === "paid" && isCard(form) !== isCard({ paymentMethod: e.target.value })
          ? { ...timing, actualDate: undefined } : form.expenseTiming }); }}>
        {[...new Set([form.paymentMethod || "", ...methods])].map(method => <option key={method} value={method}>{method || "Choose method"}</option>)}
      </select></label>
      <label>Payment state<select className={input} value={timing.state} onChange={e => update({ state: e.target.value, actualDate: e.target.value === "paid" ? timing.actualDate : undefined })}>
        <option value="unknown">Unknown / needs review</option><option value="unpaid">Unpaid</option>
        <option value="scheduled">Scheduled</option><option value="processing">Processing</option>
        <option value="paid">{isCard(form) ? "Charged by merchant" : "Paid"}</option><option value="failed">Failed / reversed</option>
      </select></label>
      <label>Scheduled payment date<input className={input} type="date" value={timing.scheduledDate || ""} onChange={e => update({ scheduledDate: e.target.value })} /></label>
      {timing.state === "paid" && <label>{isCard(form) ? "Merchant charge date" : "Actual payment date"}<input className={input} type="date" max={todayIso} value={timing.actualDate || ""} onChange={e => update({ actualDate: e.target.value })} /></label>}
    </div>
    <p role="status" className="mt-2 font-medium">{error || (date ? "Cash-basis Schedule E year: " + date.slice(0,4) : "Excluded from cash-basis expenses until paid and dated.")}</p>
    <p className="mt-1">Service dates determine allocation. Scheduled autopay alone does not confirm payment. Bank matching and tax review are separate.</p>
    <p className="mt-2">For credit cards, use the merchant charge date. Record a later card repayment as a transfer.</p>
    {!editing && transferCategory && <button type="button" className="mt-1 font-semibold text-blue-800 underline" onClick={() => {
      markEdited();
      setForm({ ...form, type: "Transfer", category: transferCategory, paymentMethod: "Credit card repayment", expenseTiming: undefined, capitalImprovement: "No" });
    }}>Record a card repayment as a transfer</button>}
  </fieldset>;
}

export function TimingReviewEditor({ txn, todayIso, save, bankRows }) {
  const [draft, setDraft] = useState(null);
  if (!draft) return <button type="button" className="mt-2 font-semibold text-blue-800 underline" onClick={() => setDraft(txn)}>Review payment timing</button>;
  const suggestion = paymentSuggestion(txn, bankRows, todayIso);
  return <div>
    {suggestion && <div className="mt-2 rounded bg-blue-50 p-2">
      <strong>{suggestion.confirmation ? "Completed confirmation" : "Linked bank statement"}</strong> {suggestion.date} | ${Math.abs(suggestion.amount ?? txn.amount).toFixed(2)} | {suggestion.description}
      <p>{suggestion.confirmation ? "Verify this date against the linked confirmation before saving." :
        "Check the posting date against payment evidence. Merchant charges can post in a later year."}</p>
      {suggestion.canPrefill && draft.paymentMethod === txn.paymentMethod && <button type="button" className="font-semibold text-blue-800 underline"
        onClick={() => setDraft({ ...draft, expenseTiming: { ...draft.expenseTiming, originalDateUnclassified: !txn.expenseTiming || txn.expenseTiming.originalDateUnclassified, state: "paid", actualDate: suggestion.date } })}>
        {suggestion.confirmation ? "Preview confirmation date" : "Preview statement date as payment"}
      </button>}
    </div>}
    <ExpenseTimingFields form={draft} setForm={setDraft} todayIso={todayIso} editing markEdited={() => {}} />
    {draft.expenseTiming?.state === "paid" && <p className="mt-2">Saving confirms the payment date for reporting. Compare any affected years with saved snapshots.</p>}
    <button type="button" className="m-2 font-semibold text-blue-800 disabled:opacity-50" disabled={!draft.expenseTiming || !!timingError(draft, todayIso)} onClick={() => {
      save(draft.expenseTiming, draft.paymentMethod);
      setDraft(null);
    }}>Save timing only</button>
    <button type="button" onClick={() => setDraft(null)}>Cancel</button>
  </div>;
}
