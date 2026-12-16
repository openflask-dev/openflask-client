import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { changedFiles, follow } from '../src/run';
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

test('a protected file is seen when it is moved away, and whatever its name holds', () => {
  const top = mkdtempSync(join(tmpdir(), 'run-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: top,
      stdio: 'pipe',
    });
  try {
    git('init', '-q', '-b', 'main');
    mkdirSync(join(top, 'tests'));
    for (const name of ['moved.js', 'é.js']) writeFileSync(join(top, 'tests', name), 'assert 1\nassert 2\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('checkout', '-qb', 'work');
    renameSync(join(top, 'tests', 'moved.js'), join(top, 'moved.js'));
    writeFileSync(join(top, 'tests', 'é.js'), 'nothing\n');
    git('add', '-A');
    git('commit', '-qm', 'change');
    assert.deepEqual(changedFiles(top, 'main').sort(), ['moved.js', 'tests/moved.js', 'tests/é.js'].sort());
  } finally {
    rmSync(top, { recursive: true });
  }
});
