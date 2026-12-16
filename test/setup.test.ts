// `flask setup` and `flask doctor` in an empty home, with stand-ins for the agents' commands.
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type * as AgentsModule from '../src/agents';
import type * as DoctorModule from '../src/doctor';

// The built files: they find the command and the skill beside themselves.
// oxlint-disable-next-line typescript/no-require-imports -- the test runs the built files, not the sources
const { doctor, setup } = require(resolve('dist/doctor.js')) as typeof DoctorModule;
// oxlint-disable-next-line typescript/no-require-imports -- the same
const { parseJsonc } = require(resolve('dist/agents.js')) as typeof AgentsModule;

function machine(...agents: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'flask-setup-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(resolve('dist/flask.js'), join(bin, 'flask'));
  for (const name of [...agents, 'git']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${root}/ran"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const env: NodeJS.ProcessEnv = { PATH: bin, HOME: join(root, 'home'), OPENFLASK_CONFIG: join(root, 'config.json') };
  mkdirSync(env.HOME!);
  return {
    root,
    env,
    home: env.HOME!,
    ran: () => (existsSync(join(root, 'ran')) ? readFileSync(join(root, 'ran'), 'utf8').trim().split('\n') : []),
  };
}

test('setup connects the agents it finds and installs the skill', () => {
  const m = machine('opencode', 'claude', 'codex');
  mkdirSync(join(m.home, '.cursor'));
  writeFileSync(join(m.home, '.cursor', 'mcp.json'), '{"mcpServers":{"other":{"command":"x"}},"keep":1}');
  assert.deepEqual(
    setup([], m.env).map((r) => [r.agent, r.ok]),
    [
      ['OpenCode', true],
      ['Claude Code', true],
      ['Codex', true],
      ['Cursor', true],
    ],
  );
  assert.deepEqual(m.ran(), [
    'opencode mcp add flask --global -- flask mcp',
    'claude mcp add --scope user flask -- flask mcp',
    'codex mcp add flask -- flask mcp',
  ]);
  const cursor = JSON.parse(readFileSync(join(m.home, '.cursor', 'mcp.json'), 'utf8'));
  assert.deepEqual(
    [cursor.keep, cursor.mcpServers.other, cursor.mcpServers.flask.args],
    [1, { command: 'x' }, [resolve('dist/flask.js'), 'mcp']],
  );
  for (const dir of ['.claude', '.agents']) {
    assert.equal(readlinkSync(join(m.home, dir, 'skills', 'flask')), resolve('skills/flask'));
    assert.match(readFileSync(join(m.home, dir, 'skills', 'flask', 'SKILL.md'), 'utf8'), /^---\nname: flask\n/);
  }
});

test('setup keeps what the person already has', () => {
  const m = machine('claude');
  writeFileSync(join(m.home, '.claude.json'), '{"mcpServers":{"flask":{"type":"http"}}}');
  mkdirSync(join(m.home, '.claude', 'skills', 'flask'), { recursive: true });
  const [claude] = setup(['claude'], m.env);
  assert.deepEqual([claude.ok, m.ran()], [false, []]);
  assert.match(claude.detail, /already exists/);
  // A settings file that cannot be rewritten without loss is left alone.
  mkdirSync(join(m.home, '.cursor'));
  const commented = '{\n  // mine\n  "mcpServers": {}\n}';
  writeFileSync(join(m.home, '.cursor', 'mcp.json'), commented);
  assert.match(setup(['cursor'], m.env)[0].detail, /left alone/);
  assert.equal(readFileSync(join(m.home, '.cursor', 'mcp.json'), 'utf8'), commented);
  assert.throws(() => setup(['emacs'], m.env), /unknown agent/);
  assert.throws(() => setup([], { ...m.env, PATH: '' }), /not on your PATH/);
  assert.deepEqual(parseJsonc('{"a":"http://x", /* c */ "b":[1,],}'), { a: 'http://x', b: [1] });
});

test('doctor says what is missing, then that all is well', async () => {
  const m = machine('codex');
  const first = await doctor(m.env);
  assert.deepEqual([first.ok, first.checks.filter((c) => !c.ok).map((c) => c.id)], [false, ['login', 'agents']]);
  assert.match(first.checks.find((c) => c.id === 'login')!.fix!, /sign in in the browser/);

  const server = createServer((req, res) =>
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(req.url === '/v1/projects' ? [{ id: 'web' }] : { email: 'dev@example.invalid' })),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(
    m.env.OPENFLASK_CONFIG!,
    JSON.stringify({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: 't' }),
  );
  mkdirSync(join(m.home, '.codex'));
  writeFileSync(join(m.home, '.codex', 'config.toml'), '[mcp_servers.flask]\ncommand = "flask"\n');
  setup(['codex'], m.env);
  try {
    const done = await doctor(m.env);
    assert.deepEqual([done.ok, done.checks.filter((c) => !c.ok)], [true, []]);
    assert.ok(!JSON.stringify(done).includes('"t"'));
  } finally {
    server.close();
  }
});
