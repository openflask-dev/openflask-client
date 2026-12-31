import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  hearsHere,
  showsPerson,
  hasHooks,
  installCodex,
  removeCodex,
  installUser,
  isOn,
  keepForPerson,
  list,
  onHook,
  removeUser,
  turn,
  userFile,
  writeProject,
  waitForSubagents,
  type HookInput,
} from '../src/auto';
import { installOpencode } from '../src/opencode';
import { news, status } from '../src/overview';
import { heardFrom, question } from '../src/together';
import { done, next, readRun, startRun, type LocalRun } from '../src/run';
import type { PipelineNode, Standards } from '../src/standards';

const nodes: PipelineNode[] = [
  {
    id: 'make',
    type: 'agent',
    agent: 'maker',
    commit: true,
    prompt: 'Do .flask-job/task.md.',
    outcomes: ['done', 'blocked'],
    display: { name: 'Make', description: 'Writes it.' },
  },
  {
    id: 'gate',
    type: 'gate',
    outcomes: ['pass', 'fail', 'violation'],
    checks: [
      { use: 'protected', name: 'protected', onFail: 'violation' },
      { use: 'command', name: 'tests', run: '{checkCommand}', onFail: 'fail' },
    ],
    display: { name: 'Checks' },
  },
  { id: 'look', type: 'agent', agent: 'critic', outcomes: ['approve', 'changes'], display: { name: 'Look' } },
  { id: 'good', type: 'terminal', outcome: 'ready', display: { name: 'good', description: 'Fit to merge.' } },
  { id: 'bad', type: 'terminal', outcome: 'rejected', display: { name: 'bad', description: 'Turned down.' } },
];
const transitions = [
  { from: 'make', on: 'done', to: 'gate' },
  { from: 'make', on: 'blocked', to: 'bad' },
  { from: 'gate', on: 'pass', to: 'look' },
  { from: 'gate', on: 'fail', to: 'make' },
  { from: 'gate', on: 'violation', to: 'bad' },
  { from: 'look', on: 'approve', to: 'good' },
  { from: 'look', on: 'changes', to: 'make' },
];
const pipeline = (id: string, useWhen: string, takes: 'task' | 'job') => ({
  id,
  name: `The ${id}`,
  description: '',
  useWhen,
  takes,
  spec: { id, startsFrom: takes, entry: 'make', display: { name: id }, nodes, transitions },
});
const standards = {
  version: '1',
  pipelines: [pipeline('usual', 'an ordinary task', 'task'), pipeline('again', 'more of it', 'job')],
  agents: ['maker', 'critic'].map((id) => ({ id, label: id, instructions: '', skills: [] })),
  checks: { alwaysProtected: [], secretPattern: 'AKIA[0-9A-Z]{16}' },
  outcomes: { ready: { push: true, pr: true }, rejected: { push: false, pr: false } },
  repositories: [
    {
      id: 'web',
      repoUrl: 'git@github.com:acme/web.git',
      defaultBranch: 'main',
      checkCommand: 'sh check.sh',
      protectedPaths: ['accept/**'],
    },
  ],
} as unknown as Standards;

// The person's own settings and list of projects are not touched by the tests.
const home = mkdtempSync(join(tmpdir(), 'flask-home-'));
process.env.CLAUDE_CONFIG_DIR = home;
process.env.OPENFLASK_CONFIG = join(home, 'config.json');

function clone() {
  const top = mkdtempSync(join(tmpdir(), 'auto-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: top, stdio: 'pipe' }).toString().trim();
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(top, file)), { recursive: true });
    writeFileSync(join(top, file), text);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.invalid');
  git('remote', 'add', 'origin', 'https://github.com/acme/web.git');
  // Nothing is fetched in a test.
  git('config', 'url./nowhere/.insteadOf', 'https://github.com/');
  write('check.sh', '! grep -rq BROKEN src.js || { echo "not ok 1 the sum is right"; exit 1; }\n');
  write('src.js', 'one\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  const show = (): string => {
    const step = next(top, standards);
    const text = news(top, step);
    step.run.shown = step.run.history.length;
    writeFileSync(join(top, '.flask-run', 'run.json'), JSON.stringify(step.run));
    return text;
  };
  const start = (task: string, pipe = 'usual') => {
    startRun(standards, { directory: top, task, pipeline: pipe, report: false });
    return show();
  };
  // What a phase's subagent leaves, and the outcome it gave.
  const phase = (node: string, visit: number, outcome: string, output: string, findings?: unknown[]) => {
    write(`.flask-run/${node}/${visit}/output.md`, `${output}\n`);
    if (findings) write(`.flask-run/${node}/${visit}/findings.json`, JSON.stringify(findings));
    done(top, outcome, '', { commit: 'Change it' });
    return show();
  };
  const run = (): LocalRun => readRun(top)!;
  const hook = (event: string, input: HookInput = {}) =>
    onHook(event, top, input, standards) as { hookSpecificOutput: Record<string, string> } | null;
  const publish = (prUrl: string) =>
    writeFileSync(
      join(top, '.flask-run', 'run.json'),
      JSON.stringify({ ...run(), published: { pushed: true, prUrl } }),
    );
  return { top, git, write, start, phase, show, run, hook, publish };
}

test('a run is told in the same shape: its phases, each as it starts and ends, and the end', () => {
  const c = clone();
  const first = c.start('Add a page\nwith details');
  // The server knows a run here as a job, and takes no other name for one.
  assert.match(c.run().id, /^job-[a-f0-9]{8}$/);
  assert.match(first, /^### OpenFlask · The usual\n/);
  assert.match(first, /\*\*Phases:\*\* 1\. Make → 2\. Checks → 3\. Look/);
  assert.match(first, /◆ OpenFlask \| Pipeline: The usual \| Phase 1\/3: Make \| STARTED$/);

  assert.match(status(c.run()), /^OpenFlask · The usual · Phase 1 of 3: Make · \d+s\n▶ Make {3}○ Checks {3}○ Look$/);
  c.write('src.js', 'two\n');
  const second = c.phase('make', 1, 'done', 'Added the page.');
  assert.ok(!second.includes('### OpenFlask'), 'the opening is told once');
  assert.match(second, /^◆ .* \| Phase 1\/3: Make \| FINISHED: done \(\d+s\)\n\nAdded the page\./);
  assert.match(second, /\*\*Changed so far:\*\* `src\.js` \(\+1 −1\)/);
  assert.match(second, /Phase 2\/3: Checks \| PASSED \(\d+s\)\nChecked: protected files, `sh check\.sh`/);
  assert.match(second, /Phase 3\/3: Look \| STARTED$/);

  const third = c.phase('look', 1, 'approve', 'Nothing to fix.');
  assert.match(third, /^◆ .* \| Phase 3\/3: Look \| FINISHED: approve/);
  assert.match(third, /\| Pipeline: The usual \| DONE: ready\n\nFit to merge\./);
  c.publish('https://github.com/acme/web/pull/7');
  assert.match(c.show(), /\*\*Pull request:\*\* https:\/\/github\.com\/acme\/web\/pull\/7$/);
  assert.match(status(c.run()), /done: ready · https:\S+pull\/7\n✔ Make {3}✔ Checks {3}✔ Look$/);
});

test('a phase that sends the work back says why, and the next round is counted', () => {
  const c = clone();
  c.start('Add a page');
  c.write('src.js', 'BROKEN\n');
  const failed = c.phase('make', 1, 'done', 'Added it.');
  assert.match(failed, /Phase 2\/3: Checks \| FAILED: fail[\s\S]*not ok 1 the sum is right/);
  assert.match(failed, /Phase 1\/3: Make \(round 2\) \| STARTED/);
  c.write('src.js', 'fine\n');
  c.phase('make', 2, 'done', 'Mended it.');
  const back = c.phase('look', 1, 'changes', 'One thing.', [
    { severity: 'high', file: 'src.js', line: 3, title: 'wrong sum' },
  ]);
  assert.match(back, /Phase 3\/3: Look \| FINISHED: changes/);
  assert.match(back, /- \*\*high:\*\* wrong sum \(`src\.js:3`\)/);
  assert.match(back, /Make \(round 3\) \| STARTED/);
});

test('a run with nothing to publish does not ask to', () => {
  const c = clone();
  c.start('Add a page');
  const end = c.phase('make', 1, 'blocked', 'It cannot be done.');
  assert.match(end, /DONE: rejected\n\nTurned down\./);
  assert.ok(!end.includes('pull request'));
});

test('a phase is given the names its files have here', () => {
  const c = clone();
  c.start('Add a page');
  const step = readFileSync(join(c.top, '.flask-run', 'STEP.md'), 'utf8');
  assert.match(step, /Do \.flask-run\/task\.md\./);
});

test('more on the last run goes on with its branch, and keeps the first request', () => {
  const c = clone();
  c.start('Add a page');
  c.write('src.js', 'two\n');
  c.phase('make', 1, 'done', 'Added it.');
  c.phase('look', 1, 'approve', 'Good.');
  const branch = c.run().branch;
  c.start('Make it blue', 'again');
  assert.equal(c.run().branch, branch);
  c.write('src.js', 'three\n');
  c.phase('make', 1, 'done', 'Blue.');
  c.phase('look', 1, 'approve', 'Good.');
  c.start('Make it red', 'again');
  assert.equal(readFileSync(join(c.top, '.flask-run', 'previous', 'original-task.md'), 'utf8'), 'Add a page\n');
});

test('a step of a work stream says which one it is in every comment', () => {
  const c = clone();
  startRun(standards, { directory: c.top, task: 'Add a page', pipeline: 'usual', report: false, step: '1/2' });
  const first = news(c.top, next(c.top, standards));
  assert.match(first, /◆ OpenFlask \| Stream step 1\/2 \| Pipeline: The usual \| Phase 1\/3: Make \| STARTED$/);
  assert.match(status(c.run()), /^OpenFlask · stream step 1\/2 · The usual/);
});

test('a follow-up after the work was merged starts a new branch from the base', () => {
  const c = clone();
  c.start('Add a page');
  c.write('src.js', 'two\n');
  c.phase('make', 1, 'done', 'Added it.');
  c.phase('look', 1, 'approve', 'Good.');
  const branch = c.run().branch;
  // Pushed, and merged into main.
  c.git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  c.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  c.start('Make it blue', 'again');
  assert.equal(c.run().branch, `${branch}--2`);
});

test('a step a person may run is proposed, agreed and built with them, and only their word moves it on', () => {
  const c = clone();
  const mine = structuredClone(standards);
  mine.pipelines[0].spec.nodes[0].by = ['flask', 'person'];
  startRun(mine, { directory: c.top, task: 'Add a page', pipeline: 'usual', report: false });
  next(c.top, mine);
  const step = () => readFileSync(join(c.top, '.flask-run', 'STEP.md'), 'utf8');
  const editing = (agent_id?: string) =>
    c.hook('before-edit', { tool_input: { file_path: join(c.top, 'src.js') }, ...(agent_id ? { agent_id } : {}) })
      ?.hookSpecificOutput.permissionDecision;
  assert.match(step(), /## This round: propose, change nothing/);
  assert.doesNotMatch(step(), /## What to do|## Agent instructions|## When it is done/);
  assert.equal(editing('a1'), 'deny');
  assert.throws(() => done(c.top, 'done', 'Built.'), /flask approve/);

  c.write('.flask-run/make/1/proposal.md', 'Change src.js.\n');
  const run = c.run();
  const state = run.together!;
  assert.match(question(c.top, state, join(c.top, '.flask-run', 'make', '1')), /Change src\.js\.[\s\S]*agree/);
  assert.throws(() => heardFrom(c.top, state), /not been asked/);
  state.asked = Date.now();
  assert.throws(() => heardFrom(c.top, state), /not answered/);
  c.hook('prompt');
  heardFrom(c.top, state);

  state.stage = 'build';
  state.notes.push('keep it small');
  writeFileSync(join(c.top, '.flask-run', 'run.json'), JSON.stringify(run));
  next(c.top, mine);
  assert.match(step(), /## This round: do what was agreed[\s\S]*Change src\.js\.[\s\S]*- keep it small/);
  assert.equal(editing('a1'), undefined);
  assert.equal(editing(), undefined);
  c.write('src.js', 'two\n');
  done(c.top, 'done', 'Built.', { approved: true });
  assert.equal(c.run().together, undefined);
  assert.match(c.git('log', '-1', '--format=%B'), /\n\nCo-authored-by: openflask <hello@openflask\.dev>/);
  // The later phases are told what the person decided.
  next(c.top, mine);
  assert.match(step(), /## What the person decided while taking part[\s\S]*- keep it small/);
});

test('a session is told which pipelines there are, and of a run under way', () => {
  const c = clone();
  const before = c.hook('session-start')!.hookSpecificOutput.additionalContext;
  assert.match(before, /- usual \("The usual"\): an ordinary task/);
  assert.match(before, /- again: a change or addition to what the last run here did/);
  assert.match(before, /accept\/\*\*/);
  assert.ok(!before.includes('under way'));
  c.start('Add a page');
  assert.match(
    c.hook('session-start')!.hookSpecificOutput.additionalContext,
    /under way: "Add a page", at the phase Make/,
  );
});

test('what a command has for the person is shown once, right after it', () => {
  const c = clone();
  assert.equal(c.hook('after-command'), null);
  keepForPerson(c.top, '### OpenFlask · X\n\n▶ **Phase 1 of 3: Make started.** Writes `it`.');
  assert.deepEqual(c.hook('after-command'), {
    systemMessage: '\nOpenFlask · X\n\n▶ Phase 1 of 3: Make started. Writes it.\n',
  });
  assert.equal(c.hook('after-command'), null);
});

test('in a run only its subagents edit, and no one a protected file', () => {
  const c = clone();
  const edit = (file: string, agent_id?: string) =>
    c.hook('before-edit', { tool_input: { file_path: join(c.top, file) }, ...(agent_id ? { agent_id } : {}) })
      ?.hookSpecificOutput.permissionDecision;
  assert.equal(edit('src.js'), undefined);
  assert.equal(edit('accept/a.js'), 'ask');
  assert.equal(edit('../elsewhere.js'), undefined);
  c.start('Add a page');
  assert.equal(edit('src.js'), 'deny');
  assert.equal(edit('src.js', 'a1'), undefined);
  assert.equal(edit('accept/a.js', 'a1'), 'deny');
  assert.equal(edit('.flask-run/make/1/output.md'), undefined);
});

test('a protected file is known through a linked folder, also in a folder that is not there yet', () => {
  const c = clone();
  const link = join(mkdtempSync(join(tmpdir(), 'link-')), 'project');
  symlinkSync(c.top, link);
  const edit = (file: string) =>
    c.hook('before-edit', { tool_input: { file_path: join(link, file) } })?.hookSpecificOutput.permissionDecision;
  assert.equal(edit('accept/a.js'), 'ask');
  assert.equal(edit('accept/new/deep/a.js'), 'ask');
  assert.equal(edit('src/new/a.js'), undefined);
});

type Written = {
  model?: string;
  env?: Record<string, string>;
  statusLine?: { command: string };
  permissions?: { allow?: string[] };
  hooks?: Record<string, unknown[]>;
};
const written = (path: string): Written => JSON.parse(readFileSync(path, 'utf8')) as Written;

test('the hooks are the person’s own, a project keeps only its part, and nothing is added twice', () => {
  const c = clone();
  const local = join(c.top, '.claude', 'settings.local.json');
  const mine = { type: 'command', command: 'mine' };
  writeFileSync(userFile(), JSON.stringify({ model: 'x', hooks: { SessionStart: [{ hooks: [mine] }] } }));
  c.write('.claude/settings.local.json', JSON.stringify({ permissions: { allow: ['Read(a)'] } }));
  assert.equal(hasHooks(c.top), false);
  for (let i = 0; i < 2; i++) {
    installUser('/client/dist/flask.js');
    writeProject(c.top, '/client/dist/flask.js');
  }
  const user = written(userFile());
  assert.equal(user.model, 'x');
  assert.equal(user.env, undefined);
  assert.equal(user.hooks!.SessionStart.length, 2);
  assert.equal(user.hooks!.PreToolUse.length, 1);
  assert.equal(user.permissions!.allow!.filter((a) => a === 'Bash(flask run:*)').length, 1);
  const project = written(local);
  assert.equal(project.hooks, undefined);
  assert.equal(project.env!.CLAUDE_CODE_FORK_SUBAGENT, '0');
  assert.match(project.statusLine!.command, /flask\.js" statusline$/);
  assert.deepEqual(project.permissions!.allow, ['Read(a)', 'Read(.flask-run/**)', 'Edit(.flask-run/**)']);
  assert.equal(hasHooks(c.top), true);
  waitForSubagents(c.top, false);
  assert.equal(written(local).env, undefined);
  removeUser();
  assert.deepEqual(written(userFile()).hooks!.SessionStart.length, 1);
  assert.equal(hasHooks(c.top), false);
});

test('the hooks count only inside Claude Code, so another agent is not left waiting for them', () => {
  const c = clone();
  installUser('/client/dist/flask.js');
  turn(c.top, true);
  assert.equal(showsPerson(c.top, { CLAUDECODE: '1' }), true);
  assert.equal(showsPerson(c.top, {}), false);
  removeUser();
});

test('Codex is held to its hooks only once they have run, and its patches are checked file by file', () => {
  const c = clone();
  process.env.CODEX_HOME = mkdtempSync(join(tmpdir(), 'codex-'));
  installCodex('/client/dist/flask.js');
  turn(c.top, true);
  const inCodex = { CODEX_HOME: process.env.CODEX_HOME, CODEX_THREAD_ID: 't', CLAUDECODE: '1' };
  assert.equal(showsPerson(c.top, inCodex), false);
  onHook('prompt', c.top, {}, standards, 'codex');
  assert.equal(showsPerson(c.top, inCodex), true);

  const patch = (file: string) => ({
    tool_input: { command: `*** Begin Patch\n*** Update File: src.js\n*** Update File: ${file}\n*** End Patch` },
  });
  const said = (file: string) => {
    const answer = onHook('before-edit', c.top, patch(file), standards, 'codex');
    return (answer?.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision;
  };
  assert.equal(said('other.js'), undefined);
  assert.equal(said('accept/a.js'), 'deny');
  removeCodex();
  assert.equal(showsPerson(c.top, inCodex), false);

  // OpenCode's plugin tells of the person's message, and cannot show them anything.
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'xdg-'));
  installOpencode('/client/dist/flask.js');
  const inOpencode = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, OPENCODE: '1' };
  onHook('prompt', c.top, {}, standards, 'opencode');
  assert.deepEqual([hearsHere(c.top, inOpencode), showsPerson(c.top, inOpencode)], [true, false]);
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.CODEX_HOME;
});

test('the OpenCode plugin passes on what happens and blocks what the hook refuses', async () => {
  const c = clone();
  const dir = mkdtempSync(join(tmpdir(), 'opencode-'));
  // Stands in for the client: it notes what it was asked, and refuses one file.
  const fake = join(dir, 'flask.js');
  writeFileSync(
    fake,
    `const fs = require('fs'); const [, , , name, from] = process.argv; const input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(join(dir, 'asked'))}, name + ' ' + from + '\\n');
if (name === 'session-start') console.log(JSON.stringify({ hookSpecificOutput: { additionalContext: 'THE RULES' } }));
if (name === 'before-edit' && input.includes('locked')) console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'no' } }));`,
  );
  process.env.XDG_CONFIG_HOME = dir;
  const module = join(dir, 'plugin.mjs');
  writeFileSync(module, readFileSync(installOpencode(fake), 'utf8'));
  delete process.env.XDG_CONFIG_HOME;

  const hooks: Record<string, (event: unknown) => Promise<void>> = {};
  const on = (kind: string) => async (name: string, run: (event: unknown) => Promise<void>) => {
    hooks[`${kind}.${name}`] = run;
  };
  const plugin = (await import(module)) as { default: { setup: (ctx: unknown) => Promise<void> } };
  await plugin.default.setup({
    location: { directory: c.top },
    session: {
      hook: on('session'),
      get: async (a: { sessionID: string }) => (a.sessionID === 'sub' ? { parentID: 'main' } : {}),
    },
    permission: { hook: on('permission') },
  });
  await hooks['session.prompt']({ sessionID: 'sub' });
  await hooks['session.prompt']({ sessionID: 'main' });
  const system: Array<{ text: string }> = [];
  await hooks['session.context']({ sessionID: 'main', system });
  assert.equal(system[0].text, 'THE RULES');
  const edit = { action: 'edit', resources: ['open.js', 'locked.js'], effect: 'allow', message: '' };
  await hooks['permission.evaluate'](edit);
  assert.deepEqual([edit.effect, edit.message], ['deny', 'no']);
  assert.deepEqual(readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n'), [
    'prompt opencode',
    'session-start opencode',
    'before-edit opencode',
    'before-edit opencode',
  ]);
});

test('a project set up is on in every clone of its repository, unless a clone says not', () => {
  const c = clone();
  c.git('remote', 'set-url', 'origin', 'git@github.com:Acme/Listed.git');
  assert.equal(isOn(c.top), false);
  list(c.top, true);
  assert.equal(isOn(c.top), true);
  turn(c.top, false);
  assert.equal(isOn(c.top), false);
  list(c.top, false);
});
