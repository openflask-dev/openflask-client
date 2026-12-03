import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atToIso } from '../src/when';

// A fixed "now" in the machine's own zone, so the answers are the same wherever the test runs.
const now = new Date(2026, 11, 3, 10, 0, 0);

test('a time of day is today, or tomorrow when it has passed', () => {
  assert.equal(atToIso('16:00', now), new Date(2026, 11, 3, 16, 0).toISOString());
  assert.equal(atToIso('9:30', now), new Date(2026, 11, 4, 9, 30).toISOString());
  assert.throws(() => atToIso('25:00', now), /not a time of day/);
});

test('a date and time without a zone is read in this machine\'s zone, and one with a zone as written', () => {
  assert.equal(atToIso('2026-12-05 16:00', now), new Date(2026, 11, 5, 16, 0).toISOString());
  assert.equal(atToIso('2026-12-05T16:00:00+01:00', now), '2026-12-05T15:00:00.000Z');
  assert.equal(atToIso('2026-12-05T16:00:00Z', now), '2026-12-05T16:00:00.000Z');
  assert.throws(() => atToIso('2026-02-31 10:00', now), /not a date and time/);
  assert.throws(() => atToIso('tomorrow', now), /write a time of day/);
});
