import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { flush } from '../src/outbox';

// The server takes a job id, job- and 8 hex characters, and turns anything else down.
test('a run kept under the name the client once gave it is sent as a job, and does not hold up the others', async () => {
  const home = mkdtempSync(join(tmpdir(), 'flask-outbox-'));
  const env = { OPENFLASK_CONFIG: join(home, 'config.json') };
  mkdirSync(join(home, 'outbox'));
  const box = { run: {}, events: [{ seq: 1, kind: 'end' }], sent: 0, started: false };
  writeFileSync(join(home, 'outbox', 'run-0000abcd.json'), JSON.stringify(box));
  const ids: string[] = [];
  const api = {
    reportLocalRun: (id: string) => {
      ids.push(id);
      return Promise.resolve({ recorded: 1 });
    },
  };
  assert.deepEqual(await flush(api, env), { sent: 1, waiting: 0 });
  assert.deepEqual(ids, ['job-0000abcd']);
  assert.deepEqual(readdirSync(join(home, 'outbox')), []);
});
