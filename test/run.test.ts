import assert from 'node:assert/strict';
import { test } from 'node:test';
import { follow } from '../src/run';
import type { PipelineSpec } from '../src/standards';

const spec: PipelineSpec = {
  id: 'p',
  entry: 'build',
  display: { name: 'P' },
  nodes: [],
  transitions: [
    { from: 'build', on: 'done', to: 'check' },
    { from: 'check', on: 'fail', to: 'build', max: 2, exhausted: 'handoff' },
  ],
};

test('a limited edge is followed until its limit, then goes where it is exhausted to', () => {
  const counts: Record<string, number> = {};
  assert.deepEqual(follow(spec, counts, 'build', 'done'), { to: 'check', exhausted: false });
  assert.deepEqual(follow(spec, counts, 'check', 'fail'), { to: 'build', exhausted: false });
  assert.deepEqual(follow(spec, counts, 'check', 'fail'), { to: 'build', exhausted: false });
  assert.deepEqual(follow(spec, counts, 'check', 'fail'), { to: 'handoff', exhausted: true });
  assert.throws(() => follow(spec, counts, 'build', 'nothing'), /nothing to go to on "nothing"/);
});
