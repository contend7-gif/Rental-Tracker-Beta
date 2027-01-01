import { useMemo, useState } from "react";
import { captureTaxVersion, compareTaxVersion, groupPaymentHistory, historyQueue } from "../../domain/paymentReview.js";

const input = "my-1 rounded border bg-white p-2 text-xs";
const link = "text-left font-semibold text-blue-800 underline";

export function PaymentReview({ scope, scopeLabel, transactions, summary, propertyFilter, openTransaction,
  currency, todayIso, bankRows, escrowDisbursements, taxVersions, saveVersion }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [note, setNote] = useState("");
  const [selection, setSelection] = useState("");
  const history = useMemo(() => historyQueue(transactions, { propertyFilter, todayIso, bankRows, escrowDisbursements }),
    [transactions, propertyFilter, todayIso, bankRows, escrowDisbursements]);
  const visible = history.filter(({ tx, suggestion }) =>
    (filter === "all" || (filter === "bank" && suggestion) || (filter === "legacy" && !tx.expenseTiming) ||
    (filter === "boundary" && [tx.date, tx.expenseTiming?.scheduledDate, suggestion?.date].some(d => /-(12|01)-/.test(d)))) &&
    [tx.date, tx.description, tx.vendor, tx.unit, tx.amount, suggestion?.date].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const versions = taxVersions.filter(v => v?.scope === scope && Array.isArray(v.lines) && Array.isArray(v.payments));
  const saved = versions.find(v => v.savedAt === selection) || versions[0];
  const current = captureTaxVersion(summary, scope, note, "");
  const diff = saved && compareTaxVersion(saved, current);
  const money = n => n == null ? "No filed entry" : currency(n);
  return <div className="mt-2 space-y-2 border-t pt-2 text-xs">
    <details>
      <summary className={link}>Payment review across all years ({history.length})</summary>
      <p className="my-2">All units in the selected property scope. Includes the unresolved bills above. Open a record and choose Review payment timing. Confirm the actual date before using a bank posting.</p>
      <div className="flex flex-wrap gap-2">
        <input className={input} aria-label="Search payment history" placeholder="Vendor, date, unit or amount" value={query} onChange={e => setQuery(e.target.value)} />
        <select className={input} aria-label="Payment review filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">All unresolved</option><option value="legacy">Legacy records without timing</option>
          <option value="bank">Evidence dates available</option><option value="boundary">December or January</option>
        </select>
      </div>
      <div className="max-h-64 overflow-auto">
        {!visible.length && <p>No unresolved payments match these filters.</p>}
        {groupPaymentHistory(visible).map(group => <section key={group.key} className="mt-2">
          <h4 className="bg-slate-100 p-2 font-semibold">{group.vendor} | Ledger month {group.month} ({group.rows.length})</h4>
          {group.rows.map(({ tx, suggestion, reason }) => <button type="button" key={tx.id} onClick={() => openTransaction(tx)}
          className="block w-full border-t py-2 text-left hover:bg-white">
          <strong className="text-blue-800">{tx.date} | {tx.description || tx.category} | {currency(tx.amount)}</strong>
          <div>{tx.unit} | {reason} {tx.expenseTiming?.scheduledDate} {suggestion && (suggestion.confirmation ? " | Confirmation " : " | Statement ") + suggestion.date}</div>
        </button>)}
        </section>)}
      </div>
    </details>
    <details>
      <summary className={link}>Tax snapshots for {scopeLabel} ({versions.length}){saved && " | " + diff.lineChanges.length + " changed line" + (diff.lineChanges.length === 1 ? "" : "s") + ", " + diff.paymentChanges.length + " changed expense" + (diff.paymentChanges.length === 1 ? "" : "s")}</summary>
      <p className="my-2">All units. Save the current calculations and any amounts and notes entered from a filed return. Missing filed amounts stay blank. This does not file, approve or lock a return. Each save adds a version.</p>
      <p>{current.lines.filter(row => row.filedAmount != null).length} filed amounts entered | {current.pending} payment dates unresolved | Computed expenses {currency(current.totalExpenses)}</p>
      <input className={input} aria-label="Snapshot label" maxLength={100} placeholder="Label this snapshot" value={note} onChange={e => setNote(e.target.value)} />
      <button type="button" disabled={!note.trim()} className="ml-2 font-semibold text-blue-800 disabled:opacity-50" onClick={() => {
        if (saveVersion({ ...current, savedAt: new Date().toISOString() })) { setNote(""); setSelection(""); }
      }}>Save comparison snapshot</button>
      {saved && <div>
        <select className={input} aria-label="Compare saved snapshot" value={saved.savedAt} onChange={e => setSelection(e.target.value)}>
          {versions.map(v => <option key={v.savedAt} value={v.savedAt}>{v.note} | {new Date(v.savedAt).toLocaleString()}</option>)}
        </select>
        <p>Saved expenses {currency(saved.totalExpenses)} | Saved net {currency(saved.net)} | Current net {currency(current.net)} | Unresolved dates {saved.pending} then, {current.pending} now</p>
        <div className="overflow-auto"><table className="w-full text-left">
          <thead><tr>{["Line","Saved calculation","Current calculation","Saved filed","Current filed"].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{saved.lines.map(old => {
            const now = current.lines.find(row => row.field === old.field);
            return <tr key={old.field} className={diff.lineChanges.some(change => change.old === old) ? "bg-amber-100" : ""}>
              <th>{old.label}</th><td>{currency(old.computedAmount)}</td><td>{money(now?.computedAmount)}</td>
              <td>{money(old.filedAmount)}<div>{old.note}</div></td><td>{money(now?.filedAmount)}<div>{now?.note}</div></td>
            </tr>;
          })}</tbody>
        </table></div>
        {diff.paymentChanges.map(({ id, old, now }) => {
          const tx = transactions.find(row => row.id === id);
          const describe = row => row ? [row.date, row.line, currency(row.amount)].join(" ") : "Outside calculation";
          return <button type="button" key={id} disabled={!tx} className={"block py-1 " + link} onClick={() => openTransaction(tx)}>
            {(now || old).label} | Saved {describe(old)} | Current {describe(now)}
          </button>;
        })}
      </div>}
    </details>
  </div>;
}
