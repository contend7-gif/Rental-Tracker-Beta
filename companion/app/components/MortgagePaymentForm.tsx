"use client";
import { useRef, useState, type FormEvent } from 'react';
import type { SnapshotLoan } from '@/lib/desktop-snapshot';
import { mortgagePaymentTotal, parseMortgagePayment, paymentFields, type MortgagePaymentReceipt } from '@/lib/mortgage-payment';

const labels = { principal: 'Principal', interest: 'Interest', escrow: 'Escrow', mortgageInsurance: 'Mortgage insurance', extraPrincipal: 'Extra principal' };
const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const dollars = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const initialAmounts = { principal: '', interest: '', escrow: '', mortgageInsurance: '', extraPrincipal: '' };

export function MortgagePaymentForm({ loan, onSaved, onClose }: {
  loan: SnapshotLoan; onSaved: (payment: MortgagePaymentReceipt) => void; onClose: () => void;
}) {
  const id = useRef('');
  const [paymentDate, setPaymentDate] = useState(localToday);
  const [amounts, setAmounts] = useState(initialAmounts);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cents = {
    principal: Math.round(Number(amounts.principal) * 100),
    interest: Math.round(Number(amounts.interest) * 100),
    escrow: Math.round(Number(amounts.escrow) * 100),
    mortgageInsurance: Math.round(Number(amounts.mortgageInsurance) * 100),
    extraPrincipal: Math.round(Number(amounts.extraPrincipal) * 100),
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    id.current ||= `lp-mobile-${crypto.randomUUID()}`;
    const entry = parseMortgagePayment({ ...cents, id: id.current, loanId: loan.id, propertyId: loan.propertyId, dueDate: loan.nextPayment, paymentDate });
    if (!entry) { setError('Enter the paid date and a payment greater than zero.'); return; }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/snapshot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry) });
      const data = await response.json() as { payment?: MortgagePaymentReceipt; error?: string };
      if (!response.ok || !data.payment) throw new Error(data.error || 'Payment could not be queued.');
      onSaved(data.payment);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Payment could not be queued.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="mortgage-payment-form" onSubmit={submit}>
    <p>Enter the posted breakdown from your lender. Include extra principal separately from regular principal.</p>
    <div className="snapshot-filters">
      <label>Date paid<input type="date" value={paymentDate} min={loan.originatedOn || undefined} max={localToday()} required onChange={event => setPaymentDate(event.target.value)} /></label>
      {paymentFields.map(field => <label key={field}>{labels[field]}<input type="number" min="0" max="1000000000" step="0.01" inputMode="decimal" placeholder="0.00" required={field === 'principal' || field === 'interest'} value={amounts[field]} onChange={event => setAmounts(previous => ({ ...previous, [field]: event.target.value }))} /></label>)}
    </div>
    <p><strong>Total paid {dollars(mortgagePaymentTotal(cents) / 100)}</strong></p>
    {error && <p className="alert error" role="alert">{error}</p>}
    <div className="mortgage-actions"><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Sending.' : 'Send to laptop'}</button><button type="button" className="secondary-button" disabled={saving} onClick={onClose}>Cancel</button></div>
  </form>;
}
