// Where the client connects and with what. OPENFLASK_URL and OPENFLASK_TOKEN win over what `flask login`
// saved.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface ClientConfig {
  url: string;
  token?: string;
  // Whether local runs are reported to the server (on unless turned off).
  reporting?: boolean;
}

export const configPath = (env: NodeJS.ProcessEnv = process.env): string =>
  env.OPENFLASK_CONFIG ?? join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'openflask', 'config.json');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ClientConfig {
  const path = configPath(env);
  const saved = (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}) as Partial<ClientConfig>;
  // Empty until signed in: there is no server to assume, it is the company's.
  const url = env.OPENFLASK_URL ?? saved.url ?? '';
  // A saved token belongs to the server it was saved for.
  const savedToken = !env.OPENFLASK_URL || env.OPENFLASK_URL === saved.url ? saved.token : undefined;
  return {
    url,
    token: env.OPENFLASK_TOKEN ?? savedToken,
    reporting: env.OPENFLASK_REPORTING ? env.OPENFLASK_REPORTING !== 'off' : saved.reporting !== false,
  };
}

export function saveConfig(config: ClientConfig, env: NodeJS.ProcessEnv = process.env): string {
  const path = configPath(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

export function removeConfig(env: NodeJS.ProcessEnv = process.env): void {
  rmSync(configPath(env), { force: true });
}
