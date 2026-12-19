import assert from 'node:assert/strict';
import test from 'node:test';
import { readSnapshotResponse } from '../lib/snapshot-client.ts';

test('retries an empty response and distinguishes a successful empty snapshot', async () => {
  let calls = 0;
  const result = await readSnapshotResponse(async () => {
    calls += 1;
    return calls === 1 ? new Response('') : Response.json({ snapshot: null });
  });
  assert.deepEqual(result, { snapshot: null });
  assert.equal(calls, 2);
});

test('reports an expired session without retrying it', async () => {
  let calls = 0;
  await assert.rejects(readSnapshotResponse(async () => {
    calls += 1;
    return new Response(null, { status: 401 });
  }), /Sign in again/);
  assert.equal(calls, 1);
});
