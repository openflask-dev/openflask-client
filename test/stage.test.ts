// Taking a step into a real clone and handing it back.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { handBack, submitStage, takeStage, type Stage } from '../src/stage';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, stdio: 'pipe' }).toString().trim();

function clones() {
  const dir = mkdtempSync(join(tmpdir(), 'stage-'));
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(dir, 'clone', '-q', 'remote.git', 'seed');
  const seed = join(dir, 'seed');
  git(seed, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  git(dir, 'clone', '-q', 'remote.git', 'mine');
  const mine = join(dir, 'mine');
  // A GitHub origin that git reads from the local stand-in.
  git(mine, 'config', 'remote.origin.url', 'https://github.com/acme/app.git');
  git(mine, 'config', `url.${join(dir, 'remote.git')}.insteadOf`, 'https://github.com/acme/app.git');
  git(mine, 'config', 'user.name', 't');
  git(mine, 'config', 'user.email', 't@example.invalid');
  return { dir, mine, remote: join(dir, 'remote.git') };
}

const stage = (over: Partial<Stage> = {}): Stage => ({
  node: 'build', visit: 1, role: 'builder', outcomes: ['done', 'blocked'], commits: true, needsCommit: ['done'], prompt: 'Do the task in .faber-run/task.md.',
  holder: null, repo: 'acme/app', branch: 'faber/abcd1234-add-it', baseBranch: 'main', task: 'Add it', instructions: 'You work in /workspace/repo.',
  skills: [{ id: 'tdd', body: 'Test first.' }], files: [{ path: 'task.md', content: 'Add it\n' }, { path: 'build/1/prompt.md', content: 'p' }], ...over,
});

function fake(current: Stage) {
  const sent: unknown[] = [];
  const took: string[] = [];
  const api = {
    stage: async () => ({ ...current }),
    take: async (id: string) => (took.push(id), (current.holder = { id: 'u', name: 'Dev' })),
    submit: async (_id: string, body: unknown) => (sent.push(body), { accepted: true }),
  };
  return { api: api as unknown as Parameters<typeof takeStage>[0], sent, took };
}

test('taking a step puts the branch and the context in your clone; submitting pushes that commit', async () => {
  const { mine, remote } = clones();
  const f = fake(stage());
  const taken = await takeStage(f.api, 'abcd1234', mine);
  assert.deepEqual([taken.node, taken.branch, f.took], ['build', 'faber/abcd1234-add-it', ['abcd1234']]);
  assert.equal(git(mine, 'branch', '--show-current'), 'faber/abcd1234-add-it');
  assert.equal(readFileSync(join(mine, '.faber-run', 'task.md'), 'utf8'), 'Add it\n');
  const notes = readFileSync(taken.read, 'utf8');
  assert.match(notes, /ignore paths like \/workspace\/repo[\s\S]*Do the task[\s\S]*Skill: tdd[\s\S]*Test first\./);
  // The context never shows up as work of theirs.
  assert.equal(git(mine, 'status', '--porcelain'), '');

  writeFileSync(join(mine, 'work.txt'), 'done\n');
  await assert.rejects(submitStage(f.api, 'abcd1234', mine, { summary: 's' }), /commit your changes first[\s\S]*work\.txt/);
  git(mine, 'add', '-A');
  git(mine, 'commit', '-q', '-m', 'work');
  const done = await submitStage(f.api, 'abcd1234', mine, { summary: 'added it' });
  assert.equal(git(remote, 'rev-parse', 'refs/heads/faber/abcd1234-add-it'), done.sha);
  assert.deepEqual(f.sent.at(-1), { outcome: 'done', summary: 'added it', sha: done.sha });

  // Rewritten history is yours to push; a newer push by someone else is not replaced.
  git(mine, 'commit', '-q', '--amend', '-m', 'work, better');
  assert.ok(await submitStage(f.api, 'abcd1234', mine, { summary: 'again' }));
  git(join(mine, '..'), 'clone', '-q', 'remote.git', 'other');
  const other = join(mine, '..', 'other');
  git(other, 'switch', '-q', 'faber/abcd1234-add-it');
  git(other, 'commit', '-q', '--allow-empty', '-m', 'someone else');
  git(other, 'push', '-q', 'origin', 'HEAD');
  git(mine, 'commit', '-q', '--amend', '-m', 'mine again');
  await assert.rejects(submitStage(f.api, 'abcd1234', mine, { summary: 'over them' }), /git push failed/);
});

test('a plan is submitted as text, with nothing pushed', async () => {
  const f = fake(stage({ node: 'plan', commits: false, needsCommit: [], outcomes: ['done'], holder: { id: 'u', name: 'Dev' } }));
  await submitStage(f.api, 'abcd1234', '/nowhere', { summary: 'planned', output: 'The plan.' });
  assert.deepEqual(f.sent, [{ outcome: 'done', summary: 'planned', output: 'The plan.' }]);
});

test('nothing is claimed or changed for the wrong clone, unsaved work, or a name that leads out', async () => {
  const { mine, dir } = clones();
  const wrong = fake(stage({ repo: 'acme/other' }));
  await assert.rejects(takeStage(wrong.api, 'abcd1234', mine), /origin is not acme\/other/);
  assert.deepEqual(wrong.took, []);
  await assert.rejects(takeStage(fake(stage({ branch: '--upload-pack=x' })).api, 'abcd1234', mine), /unexpected branch/);
  writeFileSync(join(mine, 'unsaved.txt'), 'x');
  await assert.rejects(takeStage(fake(stage()).api, 'abcd1234', mine), /commit or stash/);
  execFileSync('git', ['clean', '-qfd'], { cwd: mine });
  for (const path of ['../escape.txt', '/etc/x', 'a/../../b']) {
    await assert.rejects(takeStage(fake(stage({ files: [{ path, content: 'x' }] })).api, 'abcd1234', mine), /unexpected file name/, path);
  }
  assert.ok(!existsSync(join(dir, 'escape.txt')));
});

test('a running step is taken over only into a clean clone; handing back pushes what is committed', async () => {
  const { mine, remote } = clones();
  const current = stage();
  const calls: string[] = [];
  let waiting = false;
  const api = {
    stage: async () => {
      if (!waiting) throw Object.assign(new Error('no step of this job is waiting for a person'), { status: 409 });
      return { ...current };
    },
    checkout: async () => ({ repo: 'acme/app', branch: current.branch }),
    take: async () => (calls.push('take'), (waiting = true), (current.holder = { id: 'u', name: 'Dev' })),
    submit: async () => ({}),
    handToFaber: async (_id: string, note: string) => calls.push(`hand ${note}`),
  } as unknown as Parameters<typeof takeStage>[0];

  writeFileSync(join(mine, 'unsaved.txt'), 'x');
  await assert.rejects(takeStage(api, 'abcd1234', mine), /commit or stash/);
  // Faber's agent was not stopped for nothing.
  assert.deepEqual(calls, []);
  execFileSync('git', ['clean', '-qfd'], { cwd: mine });
  const fresh = await takeStage(api, 'abcd1234', mine);
  assert.deepEqual([calls, fresh.notes], [['take'], []]);

  writeFileSync(join(mine, 'half.txt'), 'x');
  await assert.rejects(handBack(api, 'abcd1234', mine, 'finish it'), /commit your changes first/);
  git(mine, 'add', '-A');
  git(mine, 'commit', '-q', '-m', 'half done');
  assert.deepEqual(await handBack(api, 'abcd1234', mine, 'finish it'), { handed: 'build', pushed: true });
  assert.equal(git(remote, 'rev-parse', 'refs/heads/faber/abcd1234-add-it'), git(mine, 'rev-parse', 'HEAD'));
  assert.deepEqual(calls, ['take', 'hand finish it']);
  // Taking a branch that already holds work says to look before running it.
  git(mine, 'switch', '-q', 'main');
  assert.match((await takeStage(api, 'abcd1234', mine)).notes.join(), /look at them/);
});

