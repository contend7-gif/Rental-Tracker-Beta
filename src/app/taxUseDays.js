import { leaseIsActiveByDate } from "../domain/leaseActivity.ts";

export function buildTaxUseDaysSummary({ yearFilter, todayIso, properties, propertyNameById, units, leases, usePeriods, taxDayOverrides, snapshotPropertyFilter, snapshotUnitFilter }) {
  const yearStart = `${yearFilter}-01-01`;
  const yearEnd = `${yearFilter}-12-31`;

  const scopedUnits = units.filter((unit) => {
    if (unit.name === "Shared") return false;
    if (snapshotPropertyFilter !== "all" && unit.propertyId !== snapshotPropertyFilter) return false;
    if (snapshotUnitFilter !== "all" && unit.name !== snapshotUnitFilter) return false;
    return true;
  });

  const dayList = [];
  const dayCursor = new Date(`${yearStart}T00:00:00Z`);
  const dayEnd = new Date(`${yearEnd}T00:00:00Z`);
  while (dayCursor <= dayEnd) {
    dayList.push(dayCursor.toISOString().slice(0, 10));
    dayCursor.setUTCDate(dayCursor.getUTCDate() + 1);
  }

  const rows = scopedUnits.map((unit) => {
    const property = properties.find((entry) => entry.id === unit.propertyId) || null;
    const ownedStart = property?.purchasedOn && property.purchasedOn > yearStart ? property.purchasedOn : yearStart;
    const scopedDayList = ownedStart > yearEnd ? [] : dayList.filter((day) => day >= ownedStart);
    const projected = { rental: 0, owner: 0, vacant: 0, unknown: 0 };
    let rentalDays = 0;
    let personalDays = 0;
    let vacantDays = 0;
    let untrackedDays = 0;

    scopedDayList.forEach((day) => {
      const leaseActive = leases.some((lease) => lease.propertyId === unit.propertyId && lease.unit === unit.name && leaseIsActiveByDate(lease, day));
      if (leaseActive) {
        if (day > todayIso) projected.rental += 1;
        rentalDays += 1;
        return;
      }

      const usePeriod = usePeriods
        .filter((period) => period.propertyId === unit.propertyId && period.unit === unit.name && period.startDate <= day && (!period.endDate || period.endDate >= day))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];

      const useType = String(usePeriod?.useType || "").toLowerCase();
      if (useType.includes("owner")) {
        if (day > todayIso) projected.owner += 1;
        personalDays += 1;
        return;
      }
      if (useType.includes("vacant")) {
        if (day > todayIso) projected.vacant += 1;
        vacantDays += 1;
        return;
      }
      if (useType.includes("rental")) {
        if (day > todayIso) projected.rental += 1;
        rentalDays += 1;
        return;
      }
      if (day > todayIso) projected.unknown += 1;
      untrackedDays += 1;
    });

    const overrideKey = `${yearFilter}|${unit.propertyId}|${unit.name}`;
    const override = taxDayOverrides[overrideKey] || {};
    const fairRentalDays = override.fairRentalDays === "" || override.fairRentalDays == null ? rentalDays : Number(override.fairRentalDays || 0);
    const personalUseDays = override.personalUseDays === "" || override.personalUseDays == null ? personalDays : Number(override.personalUseDays || 0);

    return {
      propertyId: unit.propertyId,
      propertyName: propertyNameById[unit.propertyId] || unit.propertyId,
      unit: unit.name,
      projected, asOf: todayIso, rentalDays, ownerDays: personalDays,
      fairRentalDays,
      personalUseDays,
      vacantDays,
      untrackedDays,
      totalDays: scopedDayList.length,
      isOverridden: [override.fairRentalDays, override.personalUseDays].some(value => value != null && value !== ""),
    };
  });

  const totals = rows.reduce(
    (acc, row) => {
      acc.fairRentalDays += row.fairRentalDays;
      acc.personalUseDays += row.personalUseDays;
      acc.vacantDays += row.vacantDays;
      acc.untrackedDays += row.untrackedDays;
      acc.totalDays += row.totalDays;
      return acc;
    },
    { fairRentalDays: 0, personalUseDays: 0, vacantDays: 0, untrackedDays: 0, totalDays: 0 },
  );

  return { rows, totals };

}

export function occupancyNote(row) {
  const p = row.projected;
  const projection = p && Object.values(p).some(Boolean)
    ? ` (includes projections after ${row.asOf}: ${p.rental} rental, ${p.owner} owner, ${p.vacant} vacant, ${p.unknown} untracked)`
    : "";
  const override = row.isOverridden ? ` | Override: ${row.fairRentalDays} rental, ${row.personalUseDays} personal` : "";
  return `Unit ${row.unit}: ${row.rentalDays ?? row.fairRentalDays} rental, ${row.ownerDays ?? row.personalUseDays} owner, ${row.vacantDays} vacant, ${row.untrackedDays} untracked${projection}${override}`;
}

// A property column can include several independent dwellings. Their financial
// allocations do not establish a single pair of line 2 counts.
export function lineTwo(rows) {
  const row = rows[0];
  const eligible = rows.length === 1 && !row.ownerDays && !row.personalUseDays &&
    !row.untrackedDays && !Object.values(row.projected || {}).some(Boolean) &&
    Number.isInteger(row.fairRentalDays) && row.fairRentalDays >= 0 &&
    row.fairRentalDays <= row.totalDays && row.personalUseDays === 0;
  return {
    fairRentalDays: eligible ? row.fairRentalDays : undefined,
    personalUseDays: eligible ? row.personalUseDays : undefined,
    occupancy: [eligible ? "Verify fair rent" : "Line 2 left blank for review. Verify dwelling scope, fair rent and personal-use exceptions.", ...rows.map(occupancyNote)].join(" | "),
  };
}
