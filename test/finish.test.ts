// Handing work you started to Faber.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { finishWork } from '../src/finish';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, stdio: 'pipe' }).toString().trim();

test('your commits are pushed and handed over; nothing starts on unsaved or missing work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'finish-'));
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(dir, 'clone', '-q', 'remote.git', 'mine');
  const mine = join(dir, 'mine');
  const remote = join(dir, 'remote.git');
  git(mine, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(mine, 'push', '-q', 'origin', 'HEAD:main');

  const started: any[] = [];
  const api = { delegate: async (input: unknown) => (started.push(input), { jobId: 'abcd1234' }) } as any;
  await assert.rejects(finishWork(api, 'web', mine, 'finish it'), /nothing of yours/);
  writeFileSync(join(mine, 'half.txt'), 'x');
  await assert.rejects(finishWork(api, 'web', mine, 'finish it'), /commit your work first[\s\S]*half\.txt/);
  assert.deepEqual(started, []);

  git(mine, 'add', '-A');
  git(mine, 'commit', '-q', '-m', 'half done');
  // Committed straight on main: it goes up under its own name, and main is not touched.
  const onMain = await finishWork(api, 'web', mine, ' finish it ');
  assert.match(onMain.branch, /^handoff\/[0-9a-f]+$/);
  assert.equal(git(remote, 'rev-parse', `refs/heads/${onMain.branch}`), git(mine, 'rev-parse', 'HEAD'));
  assert.notEqual(git(remote, 'rev-parse', 'refs/heads/main'), git(mine, 'rev-parse', 'HEAD'));
  assert.deepEqual(started, [{ project: 'web', prompt: 'finish it', continue: onMain.branch }]);

  git(mine, 'switch', '-q', '-c', 'redesign');
  assert.equal((await finishWork(api, 'web', mine, 'more')).branch, 'redesign');
  git(mine, 'switch', '-q', '-c', 'faber/abcd1234-x');
  await assert.rejects(finishWork(api, 'web', mine, 'more'), /followup/);
});
