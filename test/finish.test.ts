// Giving work to Faber: the code decides from the clone, so nobody has to guess.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { giveToFaber } from '../src/finish';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, stdio: 'pipe' }).toString().trim();

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'finish-'));
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(dir, 'clone', '-q', 'remote.git', 'mine');
  const mine = join(dir, 'mine');
  git(mine, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(mine, 'push', '-q', 'origin', 'HEAD:main');
  // The remote is a GitHub address that git reads from the local stand-in.
  git(mine, 'config', 'remote.origin.url', 'https://github.com/acme/app.git');
  git(mine, 'config', `url.${join(dir, 'remote.git')}.insteadOf`, 'https://github.com/acme/app.git');
  const started: any[] = [];
  const api = {
    delegate: async (input: unknown) => (started.push(input), { jobId: 'abcd1234', pipeline: 'standard' }),
    projects: async () => [{ id: 'web', repoUrl: 'https://github.com/acme/app' }, { id: 'api', repoUrl: 'https://github.com/acme/api' }],
  } as any;
  const commit = (name: string) => (writeFileSync(join(mine, name), 'x'), git(mine, 'add', '-A'), git(mine, 'commit', '-q', '-m', name));
  return { dir, mine, remote: join(dir, 'remote.git'), api, started, commit, give: (over: object = {}) => giveToFaber(api, { project: 'web', directory: mine, prompt: ' finish it ', ...over }) };
}

test('no work of yours here: a new job from the base branch, and it says so', async () => {
  const s = setup();
  const r = await s.give();
  assert.deepEqual([r.mode, r.jobId], ['new', 'abcd1234']);
  assert.match(r.said, /no work of yours/);
  assert.deepEqual(s.started, [{ project: 'web', prompt: 'finish it' }].map((x) => ({ ...x, pipeline: undefined, baseBranch: undefined, issue: undefined, mine: undefined })));
  // Asking for their work to be finished has nothing to finish.
  await assert.rejects(s.give({ mustFinish: true }), /nothing of yours beyond main/);
});

test('committed work is handed over, never started from scratch, and the branch is pushed without force', async () => {
  const s = setup();
  s.commit('half.txt');
  // On the base branch itself: it goes up under its own name, and main is not touched.
  const onMain = await s.give();
  assert.deepEqual([onMain.mode, onMain.commits], ['finish', 1]);
  assert.match(onMain.branch!, /^handoff\/[0-9a-f]+$/);
  assert.equal(git(s.remote, 'rev-parse', `refs/heads/${onMain.branch}`), git(s.mine, 'rev-parse', 'HEAD'));
  assert.notEqual(git(s.remote, 'rev-parse', 'refs/heads/main'), git(s.mine, 'rev-parse', 'HEAD'));
  assert.equal(s.started.at(-1).continue, onMain.branch);
  assert.match(onMain.said, /Continuing handoff\/[0-9a-f]+ \(1 commit beyond main\)/);

  git(s.mine, 'switch', '-q', '-c', 'redesign');
  assert.equal((await s.give()).branch, 'redesign');
  assert.equal(s.started.at(-1).continue, 'redesign');
});

test('what the agent cannot be trusted to judge is refused: unsaved changes, a wrong folder, a wrong repository, Faber\'s own branch', async () => {
  const s = setup();
  s.commit('half.txt');
  writeFileSync(join(s.mine, 'more.txt'), 'x');
  await assert.rejects(s.give(), /not committed[\s\S]*more\.txt[\s\S]*fresh/);
  assert.deepEqual(s.started, []);
  git(s.mine, 'add', '-A');
  git(s.mine, 'commit', '-q', '-m', 'more');

  await assert.rejects(s.give({ project: 'api' }), /clone of acme\/app, not of api/);
  await assert.rejects(s.give({ directory: tmpdir() }), /not a git clone[\s\S]*fresh/);
  git(s.mine, 'switch', '-q', '-c', 'faber/abcd1234-x');
  await assert.rejects(s.give(), /followup/);
  assert.deepEqual(s.started, []);
});

test('starting fresh despite work here happens only when it is said, and says that it left the work out', async () => {
  const s = setup();
  s.commit('half.txt');
  writeFileSync(join(s.mine, 'more.txt'), 'x');
  const r = await s.give({ fresh: true });
  assert.deepEqual([r.mode, s.started.at(-1).continue], ['new', undefined]);
  assert.match(r.said, /leaving out the work in this clone/);
  // No clone given and no instruction to ignore it: a job from nothing needs the person's word.
  const none = await s.give({ directory: tmpdir(), fresh: true });
  assert.match(none.said, /no clone was given/);
});
