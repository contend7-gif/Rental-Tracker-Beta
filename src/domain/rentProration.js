function monthBounds(billingDate) {
  const [year, month] = String(billingDate || "").split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) return null;

  const calendarDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthText = String(month).padStart(2, "0");
  return {
    monthStart: `${year}-${monthText}-01`,
    monthEnd: `${year}-${monthText}-${String(calendarDays).padStart(2, "0")}`,
  };
}

export function isSingleMonthFixedTermLease(lease) {
  if (!lease?.startDate || !lease?.endDate || normalizeLeaseAgreementType(lease) !== "fixed_term") return false;
  if (normalizeLeaseBillingCadence(lease) !== "full_term") return false;
  const termDays = leaseTermDays(lease);
  return termDays != null && termDays >= 27 && termDays <= 31;
}

export function isFullTermBillingLease(lease) {
  return normalizeLeaseBillingCadence(lease) === "full_term";
}

// Notes can flag a conflict for review, never confirm a payment or change a lease.
export function finalMonthBilling(lease, date) {
  const end = lease?.actualEndDate || lease?.endDate;
  if (!end || !date || normalizeLeaseBillingCadence(lease) !== "monthly" || leaseIsOpenEnded(lease)
    || date.slice(0, 7) !== end.slice(0, 7) || lease.startDate?.slice(0, 7) === end.slice(0, 7)) return "bill";
  const decision = lease.finalMonthRent;
  if (decision?.endDate === end && ["bill", "included"].includes(decision.treatment)) return decision.treatment;
  if (lease.extensions?.length || (lease.actualEndDate && lease.actualEndDate !== lease.endDate)) return "bill";

  const notes = String(lease.notes || "").toLowerCase().replace(/\s+/g, " ");
  const month = new Date(end + "T12:00:00Z").toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toLowerCase();
  const monthName = new RegExp("\\b" + month + "[a-z]*\\b", "g");
  const monthNumber = new RegExp("\\b0?" + Number(end.slice(5, 7)) + "/(?=\\d)", "g");
  const normalized = notes.replace(monthName, "@month").replace(monthNumber, "@month ")
    .replaceAll(end.slice(0, 7) + "-", "@month ");
  const period = /@month\.?\s*\d|(?:final|last) (?:days?|period|month)\b/;
  const noCharge = /\bno (?:additional |extra |separate |further )?(?:@month )?(?:rent|charges?|payment|prorat\w*)\b/;
  const included = /\b(?:included|covered)\b/;
  const conflict = normalized.split(/[;!?]|\.(?=\s+[a-z])/).some(part => {
    if (noCharge.test(part) && (part.includes("@month") || period.test(part))) return true;
    return period.test(part) && included.test(part) && !/\bnot (?:included|covered)\b/.test(part)
      && !/\b(?:utilities|parking|cleaning|internet|fees?)\b.{0,20}\b(?:included|covered)\b/.test(part);
  });
  return conflict ? "review" : "bill";
}

export function rentAmountForLeasePayment(lease, billingDate) {
  if (normalizeLeaseBillingCadence(lease) !== "monthly") {
    return leaseBillingAmount(lease);
  }
  return proratedRentForMonth30Day(lease, billingDate);
}

export function leaseEffectiveEndDateForMonth(lease, monthEnd) {
  if (lease.actualEndDate) return lease.actualEndDate < monthEnd ? lease.actualEndDate : monthEnd;
  if (leaseIsOpenEnded(lease)) return monthEnd;
  return lease.endDate < monthEnd ? lease.endDate : monthEnd;
}

export function proratedRentForMonth30Day(lease, billingDate) {
  const bounds = monthBounds(billingDate);
  if (!bounds || !lease?.startDate || !lease?.endDate) return null;

  if (isFullTermBillingLease(lease)) {
    return lease.startDate.slice(0, 7) === bounds.monthStart.slice(0, 7)
      ? leaseBillingAmount(lease)
      : 0;
  }

  if (normalizeLeaseBillingCadence(lease) !== "monthly") return leaseBillingAmount(lease);

  const activeStart = lease.startDate > bounds.monthStart ? lease.startDate : bounds.monthStart;
  const activeEnd = leaseEffectiveEndDateForMonth(lease, bounds.monthEnd);
  if (activeStart > activeEnd) return null;

  if (finalMonthBilling(lease, billingDate) === "included") return 0;
  if (lease?.prorationMethod === "none") return leaseBillingAmount(lease);

  const startDay = activeStart === bounds.monthStart ? 1 : Math.min(30, Number(activeStart.slice(8, 10)));
  const endDay = activeEnd === bounds.monthEnd ? 30 : Math.min(30, Number(activeEnd.slice(8, 10)));
  const activeDays = Math.max(0, endDay - startDay + 1);
  const prorated = (leaseBillingAmount(lease) * activeDays) / 30;
  return Math.round(prorated * 100) / 100;
}

import {
  leaseBillingAmount,
  leaseIsOpenEnded,
  leaseTermDays,
  normalizeLeaseAgreementType,
  normalizeLeaseBillingCadence,
} from "./leaseTerms.js";
