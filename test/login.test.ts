// Browser sign-in against a stand-in server, with a stand-in for the browser's redirect.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { browserLogin, signInOffered } from '../src/login';

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

test('the token comes back through the browser and is bound to the command that asked', async () => {
  let challenge = '';
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/auth/providers') return res.writeHead(200).end('{"cli":true}');
      const { code, verifier } = JSON.parse(body);
      const ok = code === 'one-time' && createHash('sha256').update(verifier).digest('base64url') === challenge;
      return res
        .writeHead(ok ? 200 : 400)
        .end(JSON.stringify(ok ? { token: 'flask_pat_x', idleDays: 3, maxDays: 30 } : { error: 'expired' }));
    });
  });
  const url = await listen(server);
  try {
    assert.equal(await signInOffered(url), 'browser');
    const login = await browserLogin(url, (address) => {
      const asked = new URL(address);
      challenge = asked.searchParams.get('challenge')!;
      const back = `http://127.0.0.1:${asked.searchParams.get('port')}/callback`;
      void (async () => {
        // An answer to some other request is ignored.
        assert.equal((await fetch(`${back}?code=one-time&state=forged-state-value`)).status, 404);
        assert.match(
          await (await fetch(`${back}?code=one-time&state=${asked.searchParams.get('state')}`)).text(),
          /Signed in/,
        );
      })();
    });
    assert.equal(login.token, 'flask_pat_x');
    await assert.rejects(
      browserLogin(url, () => undefined, 50),
      /nobody signed in/,
    );
  } finally {
    server.close();
  }
});

test('a server without browser sign-in is told apart', async () => {
  const server = createServer((req, res) => res.writeHead(req.url?.startsWith('/old') ? 200 : 404).end('{}'));
  const url = await listen(server);
  try {
    assert.equal(await signInOffered(url), 'none');
    await assert.rejects(signInOffered(`${url}/old`), /needs updating/);
  } finally {
    server.close();
  }
});
