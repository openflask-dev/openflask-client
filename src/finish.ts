// "Complete it with Faber": pushes what you committed and starts a job that continues from there.
// Faber works on a branch of its own, so yours stays as you left it.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { RestApi } from './api';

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

export async function finishWork(api: Pick<RestApi, 'delegate'>, project: string, directory: string, brief: string, base?: string): Promise<{ jobId: string; branch: string }> {
  const top = tryGit(resolve(directory), 'rev-parse', '--show-toplevel');
  if (!top) throw new Error('run this in a clone of the repository');
  if (!brief.trim()) throw new Error('say what you want finished');
  const left = git(top, 'status', '--porcelain', '--', '.', ':!.faber-run');
  if (left) throw new Error(`commit your work first, or Faber will not have it:\n${left}`);
  const main = base ?? tryGit(top, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '') ?? 'main';
  git(top, 'fetch', 'origin', main);
  if (git(top, 'rev-list', '--count', `origin/${main}..HEAD`) === '0') throw new Error(`there is nothing of yours beyond ${main}: commit your work first`);
  const current = tryGit(top, 'branch', '--show-current') ?? '';
  if (/^(faber|factory)\//.test(current)) throw new Error(`${current} is one of Faber's branches: ask for more on its job with "faber followup <job>"`);
  // Work committed straight on the base branch goes up under a name of its own.
  const branch = !current || current === main ? `handoff/${git(top, 'rev-parse', '--short', 'HEAD')}` : current;
  // Never forced: if the repository's branch has other commits, that is for you to settle.
  git(top, 'push', 'origin', `HEAD:refs/heads/${branch}`);
  const started = (await api.delegate({ project, prompt: brief.trim(), continue: branch, ...(base ? { baseBranch: base } : {}) })) as { jobId: string };
  return { jobId: started.jobId, branch };
}
