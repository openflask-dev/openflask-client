// The built `flask` command against a stand-in server: login, what it sends, and the agent tools.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig } from '../src/config';

const flask = resolve('dist/flask.js');

test('login saves what the server accepts; commands and agent tools use it', async () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    const ok = req.headers.authorization === 'Bearer good';
    const schedule = (id: string) => ({
      id,
      name: `Task ${id}`,
      state: 'paused',
      note: 'by hand',
      schedule: '0 3 * * *',
      timezone: 'UTC',
      nextRunAt: null,
      spentUsd: 1,
      monthlyBudgetUsd: 5,
      projects: ['web-app'],
    });
    const body = !ok
      ? { error: 'unauthenticated' }
      : req.url === '/v1/projects'
        ? [{ id: 'web-app', name: 'Web app' }]
        : req.url?.startsWith('/v1/schedules?')
          ? { total: 2, items: [schedule(req.url.endsWith('page=2') ? 'second' : 'first')] }
          : { email: 'dev@example.invalid' };
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config = join(mkdtempSync(join(tmpdir(), 'flask-')), 'config.json');
  const env = { PATH: process.env.PATH ?? '', OPENFLASK_CONFIG: config };
  const run = (args: string[], input = '') =>
    new Promise<{ code: number; out: string }>((done) => {
      const child = execFile(process.execPath, [flask, ...args], { env }, (error, stdout, stderr) =>
        done({ code: error ? 1 : 0, out: stdout + stderr }),
      );
      child.stdin?.end(input);
    });

  try {
    // No server is assumed: before signing in there is nothing to talk to.
    assert.match((await run(['projects'])).out, /not signed in/);
    assert.match((await run(['login'])).out, /say where your company's OpenFlask is/);
    assert.equal(seen.length, 0);
    const refused = await run(['login', url, '--token'], 'bad\n');
    assert.deepEqual([refused.code, loadConfig(env).token], [1, undefined]);

    const login = await run(['login', url, '--token'], 'good\n');
    assert.match(login.out, /logged in to .* as dev@example\.invalid/);
    assert.equal(JSON.parse(readFileSync(config, 'utf8')).url, url);
    assert.equal(statSync(config).mode & 0o777, 0o600);
    assert.match((await run(['projects'])).out, /web-app +Web app/);
    // Every page is listed; pausing is sent, running and resuming are pointed to the dashboard.
    const listed = (await run(['schedules'])).out;
    assert.match(listed, /first[\s\S]*paused \(by hand\)[\s\S]*second/);
    assert.equal((await run(['schedules', 'pause', 'first'])).code, 0);
    assert.ok(seen.includes('POST /v1/schedules/first/pause Bearer good'));
    const before = seen.length;
    const refused2 = await run(['schedules', 'run', 'first']);
    assert.deepEqual([refused2.code, seen.length], [1, before]);
    assert.match(refused2.out, /#schedules\/first/);
    // A saved token is not sent to another server.
    assert.equal(loadConfig({ ...env, OPENFLASK_URL: 'http://elsewhere.invalid' }).token, undefined);

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [flask, 'mcp'], env }));
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(
      ['projects', 'delegate', 'checkout', 'followup', 'merge'].every((n) => names.includes(n)),
      names.join(),
    );
    const answer = (await client.callTool({ name: 'projects', arguments: {} })) as { content: { text: string }[] };
    assert.match(answer.content[0].text, /web-app/);
    await client.close();
    assert.ok(seen.includes('GET /v1/projects Bearer good'));
  } finally {
    server.close();
  }
});

test('setup alone is the first start, and only that: later the refresh gets what is new', async () => {
  const root = mkdtempSync(join(tmpdir(), 'flask-first-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(flask, join(bin, 'flask'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n');
  chmodSync(join(bin, 'claude'), 0o755);
  let pipeline = 'standard';
  const subagent = join(root, '.claude', 'agents', 'flask-builder.md');
  const server = createServer((req, res) => {
    const ok = req.headers.authorization === 'Bearer good';
    const body = !ok
      ? { error: 'not now' }
      : req.url === '/v1/projects'
        ? [{ id: 'web-app', name: 'Web app' }]
        : req.url?.startsWith('/v1/standards')
          ? {
              version: '1',
              pipelines: [{ id: pipeline, name: pipeline, spec: { nodes: [] } }],
              agents: [
                {
                  id: 'builder',
                  label: 'Builder',
                  description: pipeline,
                  instructions: pipeline,
                  skills: [],
                  shell: true,
                },
              ],
              repositories: [],
            }
          : { email: 'dev@example.invalid' };
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = { PATH: bin, HOME: root, OPENFLASK_CONFIG: join(root, 'config.json') };
  const run = (args: string[], input = '') =>
    new Promise<{ code: number; out: string }>((done) => {
      const child = execFile(process.execPath, [flask, ...args], { env }, (error, stdout, stderr) =>
        done({ code: error ? 1 : 0, out: stdout + stderr }),
      );
      child.stdin?.end(input);
    });
  try {
    assert.match((await run(['setup'])).out, /flask setup https:/);

    const first = await run(['setup', url, '--token'], 'good\n');
    assert.equal(first.code, 0, first.out);
    assert.match(
      first.out,
      /logged in to [\s\S]*pipelines: standard[\s\S]*ok +Claude Code[\s\S]*repositories: web-app/,
    );

    assert.match(readFileSync(subagent, 'utf8'), /standard/);

    // Set up is set up: again, with the address or without, it changes nothing and asks the company for nothing new.
    writeFileSync(join(root, '.claude.json'), '{"mcpServers":{"flask":{}}}');
    pipeline = 'newer';
    for (const args of [['setup', url], ['setup']]) {
      const again = await run(args);
      assert.equal(again.code, 0, again.out);
      assert.match(again.out, /was set up here before[\s\S]*flask standards refresh/);
      assert.doesNotMatch(again.out, /logged in to|newer/);
      assert.match(readFileSync(subagent, 'utf8'), /standard/);
    }

    // The refresh is what gets the new ones, down to the agent's subagents.
    const refreshed = await run(['standards', 'refresh']);
    assert.match(refreshed.out, /newer[\s\S]*Claude Code: subagents updated \(1\)/);
    assert.match(readFileSync(subagent, 'utf8'), /newer/);
  } finally {
    server.close();
  }
});
