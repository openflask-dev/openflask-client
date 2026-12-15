// Giving work to OpenFlask from a clone. The code looks at the clone and decides, so that nobody has to
// guess: work of yours that is committed is handed over to be finished, and with none a new job
// starts from the base branch. OpenFlask works on a branch of its own: yours is never written.
import { handOver, localRunHere } from './handover';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { DelegateInput, RestApi } from './api';
import { remoteRepo } from './checkout';
import { said } from './when';

const git = (cwd: string, ...args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();
  } catch (e) {
    const said = (e as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`git ${args[0]} failed: ${said || (e as Error).message}`);
  }
};
const tryGit = (cwd: string, ...args: string[]): string | null => {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
};

export interface Clone {
  top: string;
  origin: string | null;
  base: string;
  // Empty when on no branch.
  branch: string;
  // What is changed but not committed.
  unsaved: string;
  // Commits beyond the base branch on the repository.
  commits: number;
}

// What a folder holds, or null when it is not a clone. Reads only, besides fetching the base branch.
export function inspectClone(directory: string, base?: string): Clone | null {
  const top = tryGit(resolve(directory), 'rev-parse', '--show-toplevel');
  if (!top) return null;
  const main =
    base ?? tryGit(top, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '') ?? 'main';
  tryGit(top, 'fetch', '--quiet', 'origin', main);
  const counted = tryGit(top, 'rev-list', '--count', `origin/${main}..HEAD`);
  if (counted === null)
    throw new Error(`cannot tell what is beyond ${main}: ${main} is not on the repository this clone came from`);
  return {
    top,
    origin: tryGit(top, 'config', '--get', 'remote.origin.url'),
    base: main,
    branch: tryGit(top, 'branch', '--show-current') ?? '',
    unsaved: git(top, 'status', '--porcelain', '--', '.', ':!.flask-run'),
    commits: Number(counted),
  };
}

export interface Given {
  project: string;
  directory: string;
  prompt: string;
  pipeline?: string;
  baseBranch?: string;
  issue?: string;
  // Only when the person says to ignore what they have here and start from the base branch.
  fresh?: boolean;
  // Refuse to start a new job: what is wanted is their work finished.
  mustFinish?: boolean;
  // Start at a time instead of now (a time that says its zone, or a length such as 15m). It waits in the Queue.
  startAt?: string | number;
  startIn?: string;
}

export interface Started {
  jobId: string;
  pipeline?: string;
  mode: 'finish' | 'new';
  branch?: string;
  commits?: number;
  said: string;
  // When it starts, if it was asked for at a time (epoch ms): it waits in the Queue until then.
  startsAt?: number;
}

type GiveApi = Pick<RestApi, 'delegate' | 'projects'> & Partial<Pick<RestApi, 'handOverLocalRun' | 'reportLocalRun'>>;

// Gives the work, now or, when a time is given, at that time: it waits in the Queue, with its job id already.
export async function giveToFlask(api: GiveApi, given: Given): Promise<Started> {
  let startsAt: number | undefined;
  const watching: GiveApi = {
    projects: () => api.projects(),
    delegate: async (input) => {
      const r = await api.delegate(input);
      startsAt = (r as { startsAt?: number }).startsAt;
      return r;
    },
  };
  const out = await giveNow(watching, given);
  return startsAt === undefined
    ? out
    : { ...out, startsAt, said: `${out.said} It waits in the Queue and starts at ${said(startsAt)}.` };
}

async function giveNow(api: GiveApi, given: Given): Promise<Started> {
  if (!given.prompt.trim()) throw new Error('say what is wanted');
  // A run of an OpenFlask pipeline here: OpenFlask carries it on at its step, on the same task.
  const run = !given.fresh && api.handOverLocalRun && api.reportLocalRun ? localRunHere(given.directory) : null;
  if (run) {
    const r = await handOver(api as Parameters<typeof handOver>[0], given.directory, given.prompt);
    return { jobId: r.jobId, pipeline: r.pipeline, mode: 'finish', branch: run.branch, said: r.said };
  }
  // "Work of yours" is what is beyond the branch jobs are based on: the one asked for, or else the
  // repository's own base branch on the server, which need not be the host's default branch.
  const project = ((await api.projects()) as Array<{ id: string; repoUrl?: string; defaultBranch?: string }>).find(
    (p) => p.id === given.project,
  );
  const base = given.baseBranch ?? project?.defaultBranch;
  const clone = inspectClone(given.directory, base);
  const asked = {
    project: given.project,
    prompt: given.prompt.trim(),
    pipeline: given.pipeline,
    baseBranch: given.baseBranch,
    issue: given.issue,
    ...(given.startAt !== undefined ? { startAt: given.startAt } : {}),
    ...(given.startIn ? { startIn: given.startIn } : {}),
  } satisfies DelegateInput;
  const started = async (extra: Partial<DelegateInput>) =>
    (await api.delegate({ ...asked, ...extra })) as { jobId: string; pipeline?: string };

  if (!clone) {
    if (!given.fresh)
      throw new Error(
        `${given.directory} is not a git clone, so OpenFlask cannot tell whether you have work here. Give the folder of your clone of the repository, or, only if you mean to start from nothing, say fresh.`,
      );
    if (given.mustFinish) throw new Error(`${given.directory} is not a git clone: there is nothing of yours to finish`);
    const r = await started({});
    return {
      jobId: r.jobId,
      pipeline: r.pipeline,
      mode: 'new',
      said: `Started a new job from ${base ?? 'the base branch'}: no clone was given.`,
    };
  }

  // The folder must be of the repository the project is.
  const theirs = clone.origin ? remoteRepo(clone.origin)?.toLowerCase() : undefined;
  const wanted = project?.repoUrl ? remoteRepo(project.repoUrl)?.toLowerCase() : undefined;
  if (wanted && theirs !== wanted)
    throw new Error(
      `this folder is a clone of ${theirs ?? 'another repository'}, not of ${given.project} (${wanted}): give the folder of your clone of it`,
    );

  if (clone.commits === 0 && !clone.unsaved) {
    if (given.mustFinish)
      throw new Error(`there is nothing of yours beyond ${clone.base} here: commit your work first`);
    const r = await started({});
    return {
      jobId: r.jobId,
      pipeline: r.pipeline,
      mode: 'new',
      said: `Started a new job from ${clone.base}: this clone has no work of yours.`,
    };
  }
  if (given.fresh) {
    const r = await started({});
    return {
      jobId: r.jobId,
      pipeline: r.pipeline,
      mode: 'new',
      said: `Started a new job from ${clone.base}, leaving out the work in this clone, as asked.`,
    };
  }
  if (clone.unsaved)
    throw new Error(
      `you have changes that are not committed:\n${clone.unsaved}\nCommit them and give the work to OpenFlask again to have it finished, or, only if you mean to leave them out, say fresh.`,
    );
  if (/^(flask|factory)\//.test(clone.branch))
    throw new Error(`${clone.branch} is one of OpenFlask's branches: ask for more on its job with followup`);

  // Work committed straight on the base branch goes up under a name of its own.
  const branch =
    !clone.branch || clone.branch === clone.base
      ? `handoff/${git(clone.top, 'rev-parse', '--short', 'HEAD')}`
      : clone.branch;
  // Never forced: if the repository's branch has other commits, that is for the person to settle.
  git(clone.top, 'push', 'origin', `HEAD:refs/heads/${branch}`);
  const r = await started({ continue: branch });
  const n = clone.commits;
  return {
    jobId: r.jobId,
    pipeline: r.pipeline,
    mode: 'finish',
    branch,
    commits: n,
    said: `Continuing ${branch} (${n} commit${n === 1 ? '' : 's'} beyond ${clone.base}): OpenFlask finishes it on a branch of its own.`,
  };
}

// Pushes the clone's branch and has OpenFlask check it, changing nothing.
export async function checkOwnBranch(
  api: GiveApi,
  given: { project: string; directory: string; prompt: string; issue?: string; baseBranch?: string },
): Promise<{ jobId: string; branch: string; said: string }> {
  const project = ((await api.projects()) as Array<{ id: string; defaultBranch?: string }>).find(
    (p) => p.id === given.project,
  );
  const clone = inspectClone(given.directory, given.baseBranch ?? project?.defaultBranch);
  if (!clone)
    throw new Error(`${given.directory} is not a git clone: give the folder of your clone with the work committed`);
  if (clone.unsaved)
    throw new Error(
      `you have changes that are not committed:\n${clone.unsaved}\nCommit them first, or they will not be checked.`,
    );
  if (!clone.branch || clone.branch === clone.base)
    throw new Error(`you are on ${clone.base}: put the work on a branch of its own to have it checked`);
  if (clone.commits === 0) throw new Error(`there is nothing of yours beyond ${clone.base} on ${clone.branch}`);
  git(clone.top, 'push', 'origin', `HEAD:refs/heads/${clone.branch}`);
  const r = (await api.delegate({
    project: given.project,
    prompt: given.prompt,
    branch: clone.branch,
    baseBranch: given.baseBranch,
    issue: given.issue,
  })) as { jobId: string };
  return {
    jobId: r.jobId,
    branch: clone.branch,
    said: `Checking ${clone.branch} (${clone.commits} commit${clone.commits === 1 ? '' : 's'}): OpenFlask changes nothing on it.`,
  };
}
