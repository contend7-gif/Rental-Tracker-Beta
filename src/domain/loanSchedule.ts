import { isValidIsoDate } from "./isoDate.ts";

export type EscrowChange = { effectiveDate: string; amount: number };

export function loanMonth(anchor: string, offset: number) {
  if (!isValidIsoDate(anchor)) return anchor;
  const [year, month, day] = anchor.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + offset, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

export function scheduleEscrowChange(existing: EscrowChange[] = [], date: string, value: string) {
  if (!isValidIsoDate(date)) throw new Error("Choose the first payment date for this escrow amount.");
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim()) || !Number.isSafeInteger(Math.round(Number(value) * 100))) {
    throw new Error("Enter a nonnegative monthly escrow amount with up to two decimal places.");
  }
  const next = existing.filter(change => change.effectiveDate !== date);
  return [...next, { effectiveDate: date, amount: Number(value) }].sort((a,b) => a.effectiveDate.localeCompare(b.effectiveDate));
}

export function escrowForDate(loan: Record<string, unknown>, date: string, defaults: Record<string, unknown> = {}) {
  const changes: EscrowChange[] = Array.isArray(loan.escrowSchedule) ? loan.escrowSchedule : [];
  const change = changes.filter(c => c && isValidIsoDate(c.effectiveDate) && c.effectiveDate <= date &&
    Number.isFinite(c.amount) && c.amount >= 0).sort((a,b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
  if (change) return { amount: change.amount, source: "Schedule effective " + change.effectiveDate };
  const observed = Array.isArray(defaults.escrowObservations) ? defaults.escrowObservations.find(item => item.date <= date) : null;
  if (observed) return { amount: Number(observed.amount), source: "Recorded payment " + observed.date };
  if (!Array.isArray(defaults.escrowObservations) && defaults.scheduledEscrow != null)
    return { amount: Number(defaults.scheduledEscrow), source: "Payment default" };
  return { amount: Number(loan.scheduledEscrow || 0), source: "Base loan terms" };
}
