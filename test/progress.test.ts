// What leaves a checkout while a step is held, and the hooks that send it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

// The built files: the hooks name the built command beside them.
const { installHooks } = require(resolve('dist/hooks.js')) as typeof import('../src/hooks');
const { fromHook, send, strip } = require(resolve('dist/report.js')) as typeof import('../src/report');
const { dropMark, findMark, share, writeMark } = require(resolve('dist/mark.js')) as typeof import('../src/mark');
const { news } = require(resolve('dist/watch.js')) as typeof import('../src/watch');

function checkout() {
  const top = mkdtempSync(join(tmpdir(), 'held-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: top, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  mkdirSync(join(top, '.faber-run'));
  mkdirSync(join(top, 'src'));
  writeMark(top, { jobId: 'abcd1234', node: 'build', baseBranch: 'main', share: false });
  writeFileSync(join(top, 'src', 'a.ts'), 'x');
  git('add', 'src');
  git('commit', '-q', '-m', 'Add a');
  writeFileSync(join(top, 'new.txt'), 'x');
  return top;
}

const collect = () => {
  const sent: Array<[string, any]> = [];
  return { sent, api: { progress: async (id: string, report: unknown) => void sent.push([id, report]) } as any };
};

test('by default only names go: the tool, the file, the changed files and the commits', async () => {
  const top = checkout();
  const f = collect();
  const secret = 'SECRET-CONTENT';
  assert.ok(await send(f.api, { hook_event_name: 'PostToolUse', cwd: join(top, 'src'), tool_name: 'Edit', tool_input: { file_path: join(top, 'src', 'a.ts'), new_string: secret }, tool_response: secret }));
  assert.ok(await send(f.api, { hook_event_name: 'postToolUse', workspace_roots: [top], tool_name: 'Shell', tool_input: { command: `echo ${secret}` } }));
  assert.equal(await send(f.api, { hook_event_name: 'UserPromptSubmit', cwd: top, prompt: secret }), false);
  assert.ok(await send(f.api, { hook_event_name: 'Stop', cwd: top, last_assistant_message: secret }));
  const [[id, edit], [, shell]] = f.sent;
  assert.deepEqual([id, edit.activity, shell.activity], ['abcd1234', { tool: 'Edit', file: join('src', 'a.ts') }, { tool: 'Shell' }]);
  assert.deepEqual([edit.files.sort(), edit.commits.map((c: any) => c.subject)], [['new.txt', 'src/a.ts'], ['Add a']]);
  assert.ok(!JSON.stringify(f.sent).includes(secret));
  // A file outside the checkout is not named.
  assert.equal(fromHook({ hook: 'tool', tool_name: 'read', tool_input: { filePath: '/etc/passwd' } }, top, false).report.activity!.file, undefined);
});

test('the conversation goes only once shared, with credentials taken out; nothing goes from elsewhere', async () => {
  const top = checkout();
  const f = collect();
  assert.throws(() => share(top, 'other', true), /where you took job other/);
  share(top, 'abcd1234', true);
  await send(f.api, { hook: 'prompt', cwd: top, prompt: 'use ghp_abcdefghijklmnopqrstuv and password=hunter2222' });
  assert.deepEqual(f.sent[0][1].entries, [{ type: 'user', text: 'use [credential removed] and password=[removed]' }]);
  assert.doesNotMatch(strip('Authorization: Bearer abcdefghijklmnop1234 postgres://u:pw123456@db/x'), /abcdefgh|pw123456/);
  dropMark(top, 'abcd1234');
  assert.equal(findMark(top), null);
  assert.equal(await send(f.api, { hook: 'tool', cwd: top, tool_name: 'read' }), false);
});

test('the hook command says nothing and succeeds, whatever it is given', () => {
  for (const input of ['not json', JSON.stringify({ cwd: tmpdir() }), '']) {
    const run = spawnSync(process.execPath, [resolve('dist/faber.js'), 'report'], { input, env: { PATH: process.env.PATH, FABER_CONFIG: '/nonexistent' } });
    assert.deepEqual([run.status, run.stdout.toString(), run.stderr.toString()], [0, '', ''], input);
  }
});

test('hooks are added beside the person’s own, once, and unreadable settings are left alone', () => {
  const home = mkdtempSync(join(tmpdir(), 'hooks-'));
  const env = { HOME: home };
  mkdirSync(join(home, '.claude'));
  const settings = join(home, '.claude', 'settings.json');
  writeFileSync(settings, JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } }));
  for (const agent of ['claude', 'codex', 'cursor', 'opencode'] as const) assert.deepEqual([installHooks(agent, env), installHooks(agent, env)], ['added', 'present'], agent);
  const claude = JSON.parse(readFileSync(settings, 'utf8'));
  assert.deepEqual([claude.model, claude.hooks.Stop.length, claude.hooks.Stop[0].hooks[0].command], ['x', 2, 'mine']);
  assert.match(claude.hooks.PostToolUse[0].hooks[0].command, /faber\.js" report$/);
  const cursor = JSON.parse(readFileSync(join(home, '.cursor', 'hooks.json'), 'utf8'));
  assert.deepEqual([cursor.version, Object.keys(cursor.hooks).length], [1, 5]);
  assert.ok(existsSync(join(home, '.codex', 'hooks.json')));
  assert.ok(existsSync(join(home, '.config', 'opencode', 'plugins', 'faber.js')));
  writeFileSync(settings, '{ // comment\n}');
  assert.throws(() => installHooks('claude', env), /not plain JSON/);
  assert.equal(readFileSync(settings, 'utf8'), '{ // comment\n}');
});

test('watching prints each thing once, and no control codes', () => {
  const seen = new Map();
  const entry = (type: string, text: string, tools: Array<{ name: string; input: string }> = []) => ({ type, text, tools });
  const stage = (entries: any[]) => [{ stage: 'build', round: 1, role: 'builder', entries }];
  const first = news(stage([entry('user', 'do it'), entry('assistant', 'looking', [{ name: 'read', input: 'a.ts' }])]), seen, false);
  assert.deepEqual(first, ['\n== build, builder', '> do it', '  · read a.ts']);
  const next = news(stage([entry('user', 'do it'), entry('assistant', 'looking', [{ name: 'read', input: 'a.ts' }]), entry('assistant', 'done\u001b[31m')]), seen, false);
  assert.deepEqual(next, ['looking']);
  assert.deepEqual(news(stage([entry('user', 'do it'), entry('assistant', 'looking', [{ name: 'read', input: 'a.ts' }]), entry('assistant', 'done\u001b[31m')]), seen, true), ['done[31m']);
});
