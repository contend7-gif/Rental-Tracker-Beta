export const paymentFields = ['principal', 'interest', 'escrow', 'mortgageInsurance', 'extraPrincipal'] as const;
type PaymentAmounts = Record<typeof paymentFields[number], number>;

export type MobileMortgagePayment = PaymentAmounts & {
  id: string;
  loanId: string;
  propertyId: string;
  dueDate: string;
  paymentDate: string;
};
export type MortgagePaymentStatus = 'pending' | 'synced' | 'review';
export type MortgagePaymentReceipt = { loanId: string; paymentDate: string; dueDate: string; amount: number; status: MortgagePaymentStatus };

export function mortgageDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : '';
}

export function parseMortgagePayment(value: unknown): MobileMortgagePayment | null {
  if (!value || typeof value !== 'object') return null;
  const { id, loanId, propertyId, dueDate, paymentDate } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^lp-mobile-[0-9a-f-]{36}$/.test(id)
    || typeof loanId !== 'string' || !loanId || loanId.length > 160
    || typeof propertyId !== 'string' || !propertyId || propertyId.length > 160
    || typeof dueDate !== 'string' || !mortgageDate(dueDate)
    || typeof paymentDate !== 'string' || !mortgageDate(paymentDate)) return null;
  const amounts = {} as PaymentAmounts;
  for (const field of paymentFields) {
    const cents = (value as Record<string, unknown>)[field];
    if (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000_000) return null;
    amounts[field] = cents;
  }
  if (!mortgagePaymentTotal(amounts)) return null;
  return { id, loanId, propertyId, dueDate, paymentDate, ...amounts };
}

export function mortgagePaymentTotal(amounts: PaymentAmounts): number {
  return paymentFields.reduce((sum, field) => sum + amounts[field], 0);
}

export function mortgagePaymentStatus(payment: MobileMortgagePayment, loan?: {
  propertyId: string; currentBalance: number | null; nextPayment: string;
  latestPaymentDate: string; lastMobilePaymentId: string; originatedOn: string;
}): MortgagePaymentStatus {
  if (!loan || loan.propertyId !== payment.propertyId) return 'review';
  if (loan.lastMobilePaymentId === payment.id) return 'synced';
  if (loan.nextPayment !== payment.dueDate || loan.latestPaymentDate >= payment.paymentDate
    || loan.originatedOn > payment.paymentDate || loan.currentBalance === null || loan.currentBalance <= 0
    || payment.principal + payment.extraPrincipal > Math.round(loan.currentBalance * 100)) return 'review';
  return 'pending';
}
