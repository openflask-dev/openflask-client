import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argsFor, chooseAgent, supportIn } from '../src/worktree';

test('what an agent can do with worktrees is read from its help', () => {
  const claude = supportIn('  -w, --worktree [name]   Create a git worktree')!;
  const codex = supportIn('      --worktree\n          Run the session in a new managed Git worktree')!;
  const opencode = supportIn('  --worktree, -w [=name]    Start a new session in a new git worktree')!;
  assert.deepEqual([claude.named, claude.joined], [true, false]);
  assert.deepEqual([codex.named, opencode.named, opencode.joined], [false, true, true]);
  assert.equal(supportIn('  --tmux   (requires --worktreeless)\n  --standalone'), null);

  assert.deepEqual(argsFor('claude', claude, 'fix'), ['--worktree', 'fix']);
  assert.deepEqual(argsFor('codex', codex, 'fix'), ['--worktree']);
  const run = { ...opencode, run: true };
  assert.deepEqual(argsFor('opencode', run, 'fix', 'Fix it'), ['run', '--worktree=fix', 'Fix it']);
  assert.throws(() => argsFor('opencode', run, 'fix'), /only with a task/);
});

test('one that can is used, and the person says which where several can', () => {
  const claude = { agent: 'claude' as const, path: '/c', support: { named: true, joined: false } };
  const codex = { agent: 'codex' as const, path: '/x', support: { named: false, joined: false } };
  const opencode = { agent: 'opencode' as const, path: '/o', support: null };
  assert.equal(chooseAgent([claude, opencode]), claude);
  assert.equal(chooseAgent([claude, codex], 'codex'), codex);
  assert.throws(() => chooseAgent([claude, codex]), /--agent <claude\|codex>/);
  assert.throws(() => chooseAgent([claude, opencode], 'opencode'), /lists no --worktree/);
  assert.throws(() => chooseAgent([opencode]), /no coding agent/);
});
