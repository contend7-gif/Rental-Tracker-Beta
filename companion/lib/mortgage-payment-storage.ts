import { env } from 'cloudflare:workers';
import type { DesktopSnapshot } from './desktop-snapshot';
import { mortgagePaymentStatus, mortgagePaymentTotal, type MobileMortgagePayment, type MortgagePaymentReceipt, type MortgagePaymentStatus } from './mortgage-payment';

type PaymentRow = { id: string; payload: string; status: MortgagePaymentStatus };
const database = () => (env as unknown as { DB: D1Database }).DB;
let ready: Promise<unknown> | undefined;
async function ensureSchema() {
  ready ??= database().prepare(`CREATE TABLE IF NOT EXISTS mobile_mortgage_payments (
    loan_id TEXT PRIMARY KEY, id TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'synced', 'review'))
  )`).run().catch(error => { ready = undefined; throw error; });
  await ready;
}

function receipt(payment: MobileMortgagePayment, status: MortgagePaymentStatus): MortgagePaymentReceipt {
  return { loanId: payment.loanId, paymentDate: payment.paymentDate, dueDate: payment.dueDate, amount: mortgagePaymentTotal(payment) / 100, status };
}

export async function listMortgagePaymentReceipts(snapshot: DesktopSnapshot | null) {
  if (!snapshot?.mortgagePaymentSync) return [];
  await ensureSchema();
  const { results } = await database().prepare('SELECT id, payload, status FROM mobile_mortgage_payments').all<PaymentRow>();
  return results.flatMap(row => {
    const payment = JSON.parse(row.payload) as MobileMortgagePayment;
    return snapshot.loans.some(loan => loan.id === payment.loanId && loan.propertyId === payment.propertyId)
      ? [receipt(payment, row.status)] : [];
  });
}

export async function queueMortgagePayment(snapshot: DesktopSnapshot, payment: MobileMortgagePayment) {
  await ensureSchema();
  const db = database();
  const payload = JSON.stringify(payment);
  const result = await db.prepare(`INSERT INTO mobile_mortgage_payments (loan_id, id, payload, status)
    SELECT ?, ?, ?, 'pending' WHERE EXISTS (SELECT 1 FROM desktop_snapshot WHERE id = 1 AND generated_at = ?)
    ON CONFLICT(loan_id) DO UPDATE SET id = excluded.id, payload = excluded.payload, status = excluded.status
    WHERE mobile_mortgage_payments.status <> 'pending' AND mobile_mortgage_payments.id <> excluded.id`)
    .bind(payment.loanId, payment.id, payload, snapshot.generatedAt).run();
  if (result.meta.changes) return receipt(payment, 'pending');
  const existing = await db.prepare('SELECT id, payload, status FROM mobile_mortgage_payments WHERE loan_id = ?').bind(payment.loanId).first<PaymentRow>();
  return existing?.id === payment.id && existing.payload === payload ? receipt(payment, existing.status) : null;
}

export async function syncDesktopMortgagePayments(snapshot: DesktopSnapshot) {
  if (!snapshot.mortgagePaymentSync) return [];
  await ensureSchema();
  const db = database();
  const { results } = await db.prepare("SELECT id, payload, status FROM mobile_mortgage_payments WHERE status = 'pending'").all<PaymentRow>();
  const pending: MobileMortgagePayment[] = [];
  const updates: D1PreparedStatement[] = [];
  for (const row of results) {
    const payment = JSON.parse(row.payload) as MobileMortgagePayment;
    const status = mortgagePaymentStatus(payment, snapshot.loans.find(loan => loan.id === payment.loanId));
    if (status === 'pending') pending.push(payment);
    else updates.push(db.prepare(`UPDATE mobile_mortgage_payments SET status = ? WHERE loan_id = ? AND id = ? AND status = 'pending'
      AND EXISTS (SELECT 1 FROM desktop_snapshot WHERE id = 1 AND generated_at = ?)`)
      .bind(status, payment.loanId, payment.id, snapshot.generatedAt));
  }
  if (updates.length) await db.batch(updates);
  return pending;
}

export async function clearMortgagePayments() {
  await ensureSchema();
  await database().prepare('DELETE FROM mobile_mortgage_payments').run();
}
