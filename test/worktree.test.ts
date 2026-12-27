import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseAgent, supportIn } from '../src/worktree';

test('what an agent can do with worktrees is read from its help', () => {
  assert.equal(supportIn('  -w, --worktree [name]   Create a git worktree'), 'named');
  assert.equal(supportIn('      --worktree\n          Run the session in a new managed Git worktree'), 'unnamed');
  assert.equal(supportIn('  --tmux   (requires --worktreeless)\n  --standalone'), null);
});

test('one that can is used, and the person says which where several can', () => {
  const claude = { agent: 'claude' as const, path: '/c', support: 'named' as const };
  const codex = { agent: 'codex' as const, path: '/x', support: 'unnamed' as const };
  const opencode = { agent: 'opencode' as const, path: '/o', support: null };
  assert.equal(chooseAgent([claude, opencode]), claude);
  assert.equal(chooseAgent([claude, codex], 'codex'), codex);
  assert.throws(() => chooseAgent([claude, codex]), /--agent <claude\|codex>/);
  assert.throws(() => chooseAgent([claude, opencode], 'opencode'), /lists no --worktree/);
  assert.throws(() => chooseAgent([opencode]), /no coding agent/);
});
