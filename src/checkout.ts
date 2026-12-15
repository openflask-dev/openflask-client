// `flask checkout`: gets a job's branch into the clone you are standing in. Fetch, switch and a
// fast-forward pull only, so nothing of yours is overwritten.
import { execFileSync } from 'node:child_process';

export interface CheckoutInfo {
  repo: string | null;
  branch: string;
  commands: string[];
  note: string | null;
}

// "owner/name" of a GitHub remote URL, or null.
export const remoteRepo = (url: string): string | null =>
  /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https?:\/\/(?:[^@/]+@)?github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
    url.trim(),
  )?.[1] ?? null;

export function checkoutHere(info: CheckoutInfo, cwd: string): void {
  if (!info.commands.length) throw new Error(info.note ?? 'there is nothing to check out');
  // The branch comes from the server: check it again before giving it to git.
  // `factory/` is what earlier jobs used.
  if (!/^(?:flask|factory)\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(info.branch))
    throw new Error(`unexpected branch name "${info.branch}"`);
  const git = (args: string[], stdio: 'pipe' | 'inherit' = 'inherit') =>
    execFileSync('git', args, { cwd, stdio: stdio === 'pipe' ? 'pipe' : 'inherit' });
  let origin: string;
  try {
    // The configured URL, before any rewriting git applies.
    origin = git(['config', '--get', 'remote.origin.url'], 'pipe').toString();
  } catch {
    throw new Error(`run this inside a clone of ${info.repo}`);
  }
  if (remoteRepo(origin)?.toLowerCase() !== info.repo?.toLowerCase())
    throw new Error(`this clone's origin is not ${info.repo}; run this inside a clone of it`);
  git(['fetch', 'origin', info.branch]);
  git(['switch', info.branch]);
  git(['pull', '--ff-only', 'origin', info.branch]);
}
