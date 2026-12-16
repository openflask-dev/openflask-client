// Signing in through the browser: it signs the person in to OpenFlask and sends a one-time code to this
// computer, which is exchanged for a temporary token. No token is shown or copied.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname } from 'node:os';

const WAIT_MS = 5 * 60_000;

export interface Login {
  token: string;
  idleDays: number;
  maxDays: number;
}

const trim = (url: string): string => url.replace(/\/+$/, '');

// What the server offers: "browser", or "none" when it has no sign-in at all.
export async function signInOffered(url: string): Promise<'browser' | 'none'> {
  let res: Response;
  try {
    res = await fetch(`${trim(url)}/auth/providers`, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new Error(`cannot reach the factory at ${url}: ${(e as Error).message}`);
  }
  if (res.ok) {
    const offered = (await res.json().catch(() => null)) as { cli?: boolean } | null;
    if (offered?.cli) return 'browser';
  } else if (res.status === 404) {
    return 'none';
  }
  throw new Error(
    `${url} does not offer sign-in through the browser: it needs updating, or use "flask login ${url} --token"`,
  );
}

export function openBrowser(url: string, env: NodeJS.ProcessEnv = process.env): void {
  const command = env.BROWSER || (process.platform === 'darwin' ? 'open' : 'xdg-open');
  // The address is printed too, so failing to open anything is not an error.
  const child = spawn(command, [url], { stdio: 'ignore', detached: true, env });
  child.on('error', () => undefined);
  child.unref();
}

const page = (text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>OpenFlask</title><body style="font:16px system-ui;margin:15vh auto;max-width:26em;text-align:center"><p>${text}</p>`;

export async function browserLogin(url: string, show: (address: string) => void, waitMs = WAIT_MS): Promise<Login> {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(24).toString('base64url');

  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = new Promise<Login>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('nobody signed in within 5 minutes: run "flask login" again')), waitMs);
      // oxlint-disable-next-line typescript/no-misused-promises -- the handler settles the sign-in promise itself, and answers the request
      server.on('request', async (req, res) => {
        const asked = new URL(req.url ?? '/', 'http://127.0.0.1');
        const code = asked.searchParams.get('code');
        // Anything that is not the answer to this very request is ignored.
        if (asked.pathname !== '/callback' || asked.searchParams.get('state') !== state || !code) {
          res.writeHead(404).end();
          return;
        }
        const reply = (status: number, text: string) =>
          res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(text));
        try {
          const exchanged = await fetch(`${trim(url)}/auth/cli/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ code, verifier }),
            redirect: 'error',
            signal: AbortSignal.timeout(30_000),
          });
          const body = (await exchanged.json()) as Login & { error?: string };
          if (!exchanged.ok) throw new Error(body.error ?? `sign-in failed (${exchanged.status})`);
          reply(200, 'Signed in. You can close this tab and go back to your terminal.');
          resolve(body);
        } catch (e) {
          reply(400, 'Sign-in failed. Go back to your terminal for the reason.');
          reject(e instanceof Error ? e : new Error(`sign-in failed: ${JSON.stringify(e)}`));
        }
      });
    });
    const query = new URLSearchParams({
      port: String((server.address() as AddressInfo).port),
      state,
      challenge: createHash('sha256').update(verifier).digest('base64url'),
      host: hostname(),
    });
    show(`${trim(url)}/auth/cli?${query.toString()}`);
    return await result;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  }
}
