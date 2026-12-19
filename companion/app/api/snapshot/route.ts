import { getRequestUser } from '@/lib/auth';
import { readDesktopSnapshot } from '@/lib/snapshot-storage';
import { browserAuthorization, privateHeaders } from '@/lib/turnover-http';
import { listMortgagePaymentReceipts, queueMortgagePayment } from '@/lib/mortgage-payment-storage';
import { mortgagePaymentStatus, parseMortgagePayment } from '@/lib/mortgage-payment';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  if (!getRequestUser(request)) return Response.json({ error: 'Sign in is required.' }, { status: 401 });
  try {
    const data = await readDesktopSnapshot();
    return Response.json({ ...data, mortgagePayments: await listMortgagePaymentReceipts(data.snapshot) }, { headers: privateHeaders });
  } catch (error) {
    console.error('Desktop snapshot read failed', error);
    return Response.json({ error: 'The desktop snapshot is temporarily unavailable.' }, { status: 503, headers: privateHeaders });
  }
}

export async function POST(request: Request) {
  const denied = browserAuthorization(request, true);
  if (denied) return denied;
  const error = (message: string, status: number) => Response.json({ error: message }, { status, headers: privateHeaders });
  const body = await request.text();
  if (body.length > 4096) return error('Payment entry is too large.', 413);
  let payment;
  try { payment = parseMortgagePayment(JSON.parse(body)); } catch { payment = null; }
  if (!payment || payment.paymentDate > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) {
    return error('Enter a valid paid date and payment breakdown.', 400);
  }
  const { snapshot } = await readDesktopSnapshot();
  if (!snapshot?.mortgagePaymentSync) return error('Sync the updated desktop app before logging a payment.', 409);
  const loan = snapshot.loans.find(item => item.id === payment.loanId);
  if (mortgagePaymentStatus(payment, loan) !== 'pending') {
    return error('The payment does not match the current loan schedule or balance. Refresh and check the latest desktop payment.', 409);
  }
  const saved = await queueMortgagePayment(snapshot, payment);
  if (!saved) return error('A payment is already waiting for this loan, or the loan snapshot changed. Refresh to check its status.', 409);
  return Response.json({ payment: saved }, { headers: privateHeaders });
}
