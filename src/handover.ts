// Moving a run between this machine and OpenFlask's servers. `flask finish` in a clone with a run of its own hands it to
// OpenFlask, which carries it on at its step; `flask pull` stops a job on OpenFlask and carries it on here.
import type { RestApi } from './api';
import { flush, queue } from './outbox';
import {
  adoptRun,
  cloneTop,
  commitsOf,
  contextOf,
  handedOver,
  readRun,
  runGit,
  writeContextFile,
  type LocalRun,
} from './run';
import type { Standards } from './standards';

type HandApi = Pick<RestApi, 'handOverLocalRun' | 'reportLocalRun'>;

// Whether the clone at this folder is in a run of its own (under way, or ended) on the branch it is on.
export function localRunHere(directory: string): LocalRun | null {
  try {
    const top = cloneTop(directory);
    const run = readRun(top);
    const branch = runGit(top, 'branch', '--show-current');
    return run && run.branch === branch ? run : null;
  } catch {
    return null;
  }
}

export interface HandedOver {
  jobId: string;
  taskId: string;
  at: string;
  pipeline: string;
  pushed: boolean;
  said: string;
}

// Hands the run here to OpenFlask. Under way, it carries on at its step; ended, OpenFlask finishes its work (`finish`).
export async function handOver(api: HandApi, directory: string, what?: string): Promise<HandedOver> {
  const top = cloneTop(directory);
  const run = readRun(top);
  if (!run) throw new Error('no run in this clone');
  if (run.readOnly)
    throw new Error('this run checks your own branch and changes nothing: there is nothing for OpenFlask to carry on');
  let pipeline = run.pipeline;
  let at = run.node;
  let visits = { ...run.visits };
  let counts = { ...run.counts };
  if (!at) {
    // Ended here: what is left is finished from the work on the branch, by the pipeline OpenFlask finishes work with.
    pipeline = '';
    at = '';
    visits = {};
    counts = {};
  } else if (!run.history.some((h) => h.node === at && h.visit === run.visits[at])) {
    // The step in hand was laid out here but not done: OpenFlask does that visit of it.
    visits[at] = Math.max(0, (visits[at] ?? 1) - 1);
  }
  if (runGit(top, 'status', '--porcelain', '--', '.', ':!.flask-run'))
    throw new Error('commit your changes first, or OpenFlask will not have them');
  const commits = commitsOf(top, run);
  if (!run.node && !commits)
    throw new Error(`there is nothing on ${run.branch} beyond ${run.baseBranch} for OpenFlask to finish`);
  // Never forced: if the repository's branch has other commits, that is for the person to settle.
  if (commits) runGit(top, 'push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${run.branch}`);
  const task = [
    run.task,
    ...(what?.trim() ? [`\n\nWhat is left, as the person handing it over puts it: ${what.trim()}`] : []),
  ].join('');
  const r = (await api.handOverLocalRun(run.id, {
    project: run.project,
    task,
    pipeline,
    baseBranch: run.baseBranch,
    ...(commits ? { branch: run.branch } : {}),
    at,
    counts,
    visits,
    taskId: run.taskId,
    ...(run.issue ? { issue: run.issue } : {}),
    context: contextOf(top),
  })) as { jobId: string; taskId: string };
  const ended = handedOver(top, run, `handed to OpenFlask as job ${r.jobId}`);
  queue(ended);
  if (ended.report) await flush(api).catch(() => undefined);
  return {
    jobId: r.jobId,
    taskId: r.taskId,
    at: at || '(start)',
    pipeline: pipeline || 'finish',
    pushed: commits > 0,
    said: `OpenFlask carries on ${run.node ? `at "${at}" of ${pipeline}` : `finishing its work`} as job ${r.jobId}${commits ? `, from the ${commits} commit${commits === 1 ? '' : 's'} pushed to ${run.branch}` : ''}.`,
  };
}

// Stops a running job on OpenFlask and carries it on here, at the step it was at, with its work and its context.
export async function pull(
  api: Pick<RestApi, 'pull' | 'status' | 'artifacts'>,
  jobId: string,
  directory: string,
  standards: Standards,
  report: boolean,
  waitMs = 180_000,
): Promise<LocalRun> {
  const top = cloneTop(directory);
  const info = (await api.pull(jobId)) as Parameters<typeof adoptRun>[1]['job'];
  // The stop pushes what the job had done; it is waited for, so that nothing of it is missing here.
  const until = Date.now() + waitMs;
  for (;;) {
    const st = (await api.status(info.jobId)) as { workflowStatus?: string };
    if (st.workflowStatus && st.workflowStatus !== 'RUNNING') break;
    if (Date.now() > until)
      throw new Error(`job ${info.jobId} has not stopped yet: run flask pull ${info.jobId} again in a moment`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  const run = adoptRun(standards, { directory: top, job: info, report });
  for (const path of ((await api.artifacts(info.jobId)) as string[]) ?? []) {
    if (/(^|\/)(shared-)?transcript\.json$|progress\.json$/.test(path)) continue;
    const content = await api.artifacts(info.jobId, path).catch(() => null);
    if (typeof content === 'string') writeContextFile(top, path, content);
  }
  return run;
}
