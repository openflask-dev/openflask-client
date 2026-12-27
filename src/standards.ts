// The company's standards, kept on this machine: the pipelines, each agent's instructions and skills, the checks'
// rules and the repositories. A local run works from this copy, so it does not need the server. The copy is
// refreshed whenever the server answers quickly, or on `flask standards refresh`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RestApi } from './api';
import { configPath } from './config';
import type { Harness, ModelRun } from './models';

export interface PipelineNode {
  id: string;
  type: 'agent' | 'gate' | 'merge' | 'terminal';
  agent?: string;
  // Who may run the step: "person" among them means a person takes part in it here.
  by?: string[];
  session?: 'continue' | 'fresh';
  outcomes?: string[];
  commit?: boolean;
  prompt?: string;
  gate?: string;
  checks?: Array<{ use: 'changed' | 'protected' | 'secrets' | 'command'; name: string; run?: string; onFail: string }>;
  method?: string;
  outcome?: string;
  // What an agent step runs on (missing from standards of an older server).
  run?: ModelRun;
  display: { name: string; description?: string };
}

export interface PipelineSpec {
  id: string;
  startsFrom?: 'task' | 'job' | 'branch' | 'commits';
  entry: string;
  display: { name: string; description?: string };
  nodes: PipelineNode[];
  transitions: Array<{ from: string; on: string; to: string; max?: number; exhausted?: string }>;
}

export interface Standards {
  version: string;
  pipelines: Array<{
    id: string;
    name: string;
    description: string;
    useWhen: string;
    takes: string;
    spec: PipelineSpec;
  }>;
  agents: Array<{
    id: string;
    label: string;
    description: string;
    instructions: string;
    skills: Array<{ id: string; body: string }>;
    shell: boolean;
    run?: ModelRun;
  }>;
  harnesses?: Record<string, Harness>;
  checks: { alwaysProtected: string[]; secretPattern: string };
  // What each way of ending does to the repository (missing from standards kept before it was sent).
  outcomes?: Record<string, { push: boolean; pr: boolean }>;
  repositories: Array<{
    id: string;
    repoUrl: string;
    defaultBranch: string;
    checkCommand: string;
    protectedPaths: string[];
    setup?: string;
  }>;
}

interface Cached {
  url: string;
  fetchedAt: number;
  standards: Standards;
}

export const standardsPath = (env: NodeJS.ProcessEnv = process.env): string =>
  join(dirname(configPath(env)), 'standards.json');

export function cachedStandards(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): (Cached & { stale?: string }) | null {
  const path = standardsPath(env);
  if (!existsSync(path)) return null;
  try {
    const cached = JSON.parse(readFileSync(path, 'utf8')) as Cached;
    // A copy is the company's that it came from.
    return cached.url === url ? cached : null;
  } catch {
    return null;
  }
}

function save(cached: Cached, env: NodeJS.ProcessEnv): void {
  const path = standardsPath(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(cached)}\n`, { mode: 0o600 });
}

// The standards to run by: fetched when the server answers within `waitMs`, else the copy kept here. Fails only
// when there is neither.
export async function loadStandards(
  api: Pick<RestApi, 'standards'>,
  url: string,
  opts: { waitMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ standards: Standards; fresh: boolean; fetchedAt: number; why?: string }> {
  const env = opts.env ?? process.env;
  const kept = cachedStandards(url, env);
  try {
    const standards = (await api.standards(opts.waitMs ?? 2500)) as Standards;
    const fetchedAt = Date.now();
    save({ url, fetchedAt, standards }, env);
    return { standards, fresh: true, fetchedAt };
  } catch (e) {
    if (!kept)
      throw new Error(
        `no copy of the standards on this machine, and the server cannot give one (${(e as Error).message}). Run "flask standards refresh" once it answers.`,
      );
    return { standards: kept.standards, fresh: false, fetchedAt: kept.fetchedAt, why: (e as Error).message };
  }
}
