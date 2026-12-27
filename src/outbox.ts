// Reporting a local run to OpenFlask, when reporting is on. What happened is kept on this machine first and sent
// when OpenFlask answers, so a run never waits for the server and nothing is lost while it is down. Sent again, an
// event changes nothing on the server.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RestApi } from './api';
import { configPath } from './config';
import type { LocalRun } from './run';

interface Event {
  seq: number;
  kind: 'step' | 'end';
  node: string;
  agent?: string;
  visit: number;
  outcome: string;
  summary: string;
  at: number;
  next: string | null;
  prUrl?: string;
}

interface Outbox {
  run: {
    taskId: string;
    projectId: string;
    pipeline: string;
    title: string;
    branch: string;
    baseBranch: string;
    startedAt: number;
    issue?: string;
  };
  events: Event[];
  // How many of them OpenFlask has; and whether it knows the run at all.
  sent: number;
  started: boolean;
}

const folder = (env: NodeJS.ProcessEnv): string => join(dirname(configPath(env)), 'outbox');
const fileOf = (id: string, env: NodeJS.ProcessEnv): string => join(folder(env), `${id}.json`);

// The run's events, from its own record: one for each step that ended, and one for its end.
function eventsOf(run: LocalRun): Event[] {
  const steps = run.history.map((h, i): Event => {
    const node = run.spec.nodes.find((n) => n.id === h.node);
    return {
      seq: i + 1,
      kind: 'step',
      node: h.node,
      ...(node?.agent ? { agent: node.agent } : {}),
      visit: h.visit,
      outcome: h.outcome,
      summary: h.summary,
      at: h.at,
      next: run.history[i + 1]?.node ?? run.node ?? null,
    };
  });
  return run.node
    ? steps
    : [
        ...steps,
        {
          seq: steps.length + 1,
          kind: 'end',
          node: run.history.at(-1)?.node ?? '',
          visit: 0,
          outcome: run.outcome ?? 'stopped',
          summary: '',
          at: Date.now(),
          next: null,
          ...(run.published?.prUrl ? { prUrl: run.published.prUrl } : {}),
        },
      ];
}

// Brings the run's outbox up to date with what it has done. Nothing for a run that is not reported.
export function queue(run: LocalRun, env: NodeJS.ProcessEnv = process.env): void {
  if (!run.report) return;
  const file = fileOf(run.id, env);
  const kept = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Outbox) : null;
  const events = eventsOf(run);
  // What was recorded already stays as it was (its time included).
  const merged = [...(kept?.events ?? []), ...events.slice(kept?.events.length ?? 0)];
  const box: Outbox = {
    run: {
      taskId: run.taskId,
      projectId: run.project,
      pipeline: run.pipeline,
      title: run.task,
      branch: run.branch,
      baseBranch: run.baseBranch,
      startedAt: run.startedAt,
      ...(run.issue ? { issue: run.issue } : {}),
    },
    events: merged,
    sent: kept?.sent ?? 0,
    started: kept?.started ?? false,
  };
  mkdirSync(folder(env), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(box)}\n`, { mode: 0o600 });
}

// Sends what OpenFlask does not have yet, for every reported run on this machine. A run whose end OpenFlask has is
// forgotten here. Returns what could not be sent, so the person can be told once.
export async function flush(
  api: Pick<RestApi, 'reportLocalRun'>,
  env: NodeJS.ProcessEnv = process.env,
  waitMs = 3000,
): Promise<{ sent: number; waiting: number; error?: string }> {
  if (!existsSync(folder(env))) return { sent: 0, waiting: 0 };
  let sent = 0;
  let waiting = 0;
  let error: string | undefined;
  for (const name of readdirSync(folder(env)).filter((n) => n.endsWith('.json'))) {
    const file = join(folder(env), name);
    const box = JSON.parse(readFileSync(file, 'utf8')) as Outbox;
    const id = name.slice(0, -'.json'.length);
    const rest = box.events.slice(box.sent);
    if (!rest.length && box.started) continue;
    if (error) {
      waiting += rest.length || 1;
      continue;
    }
    try {
      // Runs started before they were named as the server names them are still waiting here under "run-".
      await api.reportLocalRun(id.replace(/^run-/, 'job-'), box.run, rest, waitMs);
      sent += rest.length;
      box.sent = box.events.length;
      box.started = true;
      if (box.events.at(-1)?.kind === 'end') rmSync(file, { force: true });
      else writeFileSync(file, `${JSON.stringify(box)}\n`, { mode: 0o600 });
    } catch (e) {
      error = (e as Error).message;
      waiting += rest.length || 1;
    }
  }
  return { sent, waiting, ...(error ? { error } : {}) };
}
