import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkoutHere, remoteRepo } from '../src/checkout';
import { waitForJob } from '../src/wait';

test('flask checkout switches to the branch, only inside a clone of that repository', () => {
  assert.equal(remoteRepo('git@github.com:acme/app.git'), 'acme/app');
  assert.equal(remoteRepo('https://github.com/acme/app'), 'acme/app');
  assert.equal(remoteRepo('https://evil.example/acme/app'), null);

  const dir = mkdtempSync(join(tmpdir(), 'checkout-'));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, stdio: 'pipe' })
      .toString()
      .trim();
  git(dir, 'init', '-q', '-b', 'main', 'remote');
  git(join(dir, 'remote'), 'commit', '-q', '--allow-empty', '-m', 'init');
  git(dir, 'clone', '-q', 'remote', 'mine');
  git(join(dir, 'remote'), 'switch', '-q', '-c', 'flask/abcd1234-add-it');
  writeFileSync(join(dir, 'remote', 'work.txt'), 'done\n');
  git(join(dir, 'remote'), 'add', '-A');
  git(join(dir, 'remote'), 'commit', '-q', '-m', 'factory work');

  const mine = join(dir, 'mine');
  const info = { repo: 'acme/app', branch: 'flask/abcd1234-add-it', commands: ['x'], note: null };
  assert.throws(() => checkoutHere(info, mine), /origin is not acme\/app/);
  // A GitHub origin that git reads from the local stand-in.
  git(mine, 'config', 'remote.origin.url', 'https://github.com/acme/app.git');
  git(mine, 'config', `url.${join(dir, 'remote')}.insteadOf`, 'https://github.com/acme/app.git');
  checkoutHere(info, mine);
  assert.equal(git(mine, 'branch', '--show-current'), 'flask/abcd1234-add-it');
  assert.equal(git(mine, 'log', '-1', '--format=%s'), 'factory work');
  assert.throws(() => checkoutHere({ ...info, branch: '--upload-pack=x' }, mine), /unexpected branch/);
});

test('wait returns when the job ends, and treats a not-yet-started job as queued', async () => {
  const answers = [null, { workflowStatus: 'RUNNING', phase: 'build' }, { workflowStatus: 'COMPLETED', phase: 'done' }];
  const api = {
    status: async () => {
      const next = answers.shift();
      if (!next) throw Object.assign(new Error('workflow not found'), { status: 404 });
      return next;
    },
  };
  const phases: string[] = [];
  const r = await waitForJob(api, 'a', 5000, 10, (p) => phases.push(p));
  assert.deepEqual([r.done, r.workflowStatus, phases], [true, 'COMPLETED', ['build', 'done']]);
  assert.equal(
    (await waitForJob({ status: async () => ({ workflowStatus: 'RUNNING', phase: 'build' }) }, 'a', 30, 10)).done,
    false,
  );
});
