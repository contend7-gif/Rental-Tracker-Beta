import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeDesktopSnapshot } from '../lib/desktop-snapshot.ts';
import { summarizeMortgages } from '../lib/mortgage-overview.ts';

test('adds each lien and counts each property value once, with missing valuations shown as unavailable', () => {
  const snapshot = normalizeDesktopSnapshot({
    version: 1, generatedAt: '2026-12-02T12:00:00Z',
    properties: [{ id: 'duplex', currentValue: 259000, purchaseValue: 254000 }, { id: 'other', purchaseValue: 100000 }],
    loans: [
      { id: 'primary', propertyId: 'duplex', currentBalance: 240000, scheduledPI: 1400, scheduledEscrow: 300, scheduledMortgageInsurance: 60, nextPayment: '2027-01-01' },
      { id: 'second', propertyId: 'duplex', currentBalance: 12000, scheduledPI: 147, scheduledEscrow: 0, scheduledMortgageInsurance: 0, nextPayment: '2026-12-15' },
    ],
  });
  const duplex = summarizeMortgages(snapshot.properties.slice(0, 1), snapshot.loans);
  assert.equal(duplex.debt, 252000);
  assert.equal(duplex.equity, 7000);
  assert.equal(duplex.loanToValue.toFixed(1), '97.3');
  assert.equal(duplex.purchaseEquity, 2000);
  assert.equal(duplex.purchaseLoanToValue.toFixed(1), '99.2');
  assert.equal(duplex.scheduledPayment, 1907);
  assert.equal(duplex.nextDue, '2026-12-15');
  assert.equal(summarizeMortgages(snapshot.properties, snapshot.loans).equity, null);
  assert.equal(summarizeMortgages(snapshot.properties, snapshot.loans).purchaseEquity, 102000);
});
