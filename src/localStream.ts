// A work stream run on this machine: a parent issue's sub-issues one after another, each an ordinary local run
// based on a stream branch and merged into it when it ends ready, then one pull request to the base. The rules are
// those of a stream on OpenFlask's servers; OpenFlask is asked for the sub-issues and told how the stream goes, and the
// person's own git and GitHub access do the rest. Where the stream has got to is kept in the clone's git folder,
// so it carries on after the session that started it has gone.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RestApi } from './api';
import { onPath } from './agents';
import { cloneTop, readRun, repositoryOf, runGit, runTryGit, startRun, type LocalRun } from './run';
import type { Standards } from './standards';

interface Sub {
  id: string;
  ref?: string;
  closes?: string;
  title: string;
  text: string;
  open: boolean;
  blockedBy: string[];
  pipeline?: string;
}
interface Tree {
  issue: string;
  ref?: string;
  closes?: string;
  title: string;
  body: string;
  refused?: string;
  subs: Sub[];
}

export interface LocalStream {
  id: string;
  projectId: string;
  issueId: string;
  issueRef?: string;
  // The line by which the final pull request closes the parent.
  closes?: string;
  title: string;
  branch: string;
  baseBranch: string;
  pipeline?: string;
  state: 'running' | 'paused' | 'done';
  current?: { issueId: string; jobId: string };
  done: Array<{ issueId: string; title: string; jobId?: string; prUrl?: string }>;
  items: Array<{ issueId: string; ref?: string; title: string; open: boolean }>;
  note?: string;
  prUrl?: string;
  report: boolean;
  createdAt: number;
}

type StreamApi = Pick<RestApi, 'issueTree' | 'reportLocalStream' | 'openLocalPullRequest' | 'finishIssue'>;

// How a person names an issue of the stream.
const named = (s: LocalStream, issueId: string): string => s.items.find((i) => i.issueId === issueId)?.ref ?? issueId;
// What OpenFlask is asked by: the number alone for an issue of the repository, as an address cannot carry the rest.
const asked = (issueId: string): string => (issueId.includes('#') ? issueId.slice(issueId.indexOf('#') + 1) : issueId);

const fileOf = (top: string): string => resolve(top, runGit(top, 'rev-parse', '--git-path', 'flask-stream.json'));
export function readStream(top: string): LocalStream | null {
  const file = fileOf(top);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as LocalStream) : null;
}
const save = (top: string, s: LocalStream): void => writeFileSync(fileOf(top), `${JSON.stringify(s, null, 2)}\n`);

// OpenFlask is told the whole stream each time, so a time it could not be reached is made up by the next.
async function tell(api: StreamApi, s: LocalStream, say: (line: string) => void): Promise<void> {
  if (!s.report) return;
  const { report: _report, pipeline: _pipeline, ...view } = s;
  await api
    .reportLocalStream(view)
    .catch((e: Error) => say(`(OpenFlask could not be told how the stream goes: ${e.message})`));
}

const gh = (top: string, args: string[]): string =>
  execFileSync('gh', args, { cwd: top, stdio: 'pipe' }).toString().trim();

// Through OpenFlask, which knows the tracker; a GitHub issue can also be closed with the person's own `gh`.
async function closeIssue(
  api: StreamApi,
  top: string,
  stream: LocalStream,
  issueId: string,
  comment: string,
  say: (line: string) => void,
): Promise<void> {
  const name = named(stream, issueId);
  // Said only if neither way closes it: otherwise the person is told of an issue to close that is closed.
  let why: string;
  try {
    await api.finishIssue(stream.projectId, asked(issueId), comment);
    return;
  } catch (e) {
    why = `OpenFlask: ${(e as Error).message.slice(0, 200)}`;
  }
  const [repo, number] = issueId.split('#');
  if (number && onPath('gh', process.env)) {
    try {
      gh(top, ['issue', 'close', number, '-R', repo, '--comment', comment]);
      return;
    } catch (e) {
      why += `; gh: ${(e as Error).message.slice(0, 200)}`;
    }
  }
  say(`Close ${name} yourself: merging into the stream branch does not close it (${why}).`);
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, 6)
    .join('-')
    .slice(0, 48);
const itemsOf = (subs: Sub[]) =>
  subs.map((s) => ({ issueId: s.id, ...(s.ref ? { ref: s.ref } : {}), title: s.title, open: s.open }));

export async function startStream(
  api: StreamApi,
  standards: Standards,
  opts: { directory: string; issue: string; project?: string; pipeline?: string; report: boolean },
  say: (line: string) => void,
): Promise<boolean> {
  const top = cloneTop(opts.directory);
  const before = readStream(top);
  if (before && before.state !== 'done')
    throw new Error(
      `a stream is under way here (${before.id}, ${before.issueRef ?? before.issueId}): carry it on with flask next, or give it up with flask run --stop`,
    );
  if (readRun(top)?.node) throw new Error('a run is under way here: finish it or end it with flask run --stop first');
  const repo = repositoryOf(top, standards, opts.project);
  // A number for an issue of the repository; otherwise as the tracker names it (ENG-12).
  const wanted = /^(?:[\w.-]+\/[\w.-]+)?#?(\d+)$/.exec(opts.issue.trim())?.[1] ?? opts.issue.trim();
  if (!wanted) throw new Error('name the parent issue: flask run --stream <issue>');
  const tree = (await api.issueTree(repo.id, wanted)) as Tree;
  if (tree.refused) throw new Error(tree.refused);
  if (runGit(top, 'status', '--porcelain', '--', '.', ':!.flask-run'))
    throw new Error('commit or stash your changes first');
  const id = `wst-${randomBytes(4).toString('hex')}`;
  const branch = `flask/${id}${slug(tree.title) ? `-${slug(tree.title)}` : ''}`;
  runGit(top, 'fetch', '--quiet', 'origin', repo.defaultBranch);
  runGit(top, 'push', '--quiet', 'origin', `origin/${repo.defaultBranch}:refs/heads/${branch}`);
  const stream: LocalStream = {
    id,
    projectId: repo.id,
    issueId: tree.issue,
    ...(tree.ref ? { issueRef: tree.ref } : {}),
    ...(tree.closes ? { closes: tree.closes } : {}),
    title: tree.title,
    branch,
    baseBranch: repo.defaultBranch,
    ...(opts.pipeline ? { pipeline: opts.pipeline } : {}),
    state: 'running',
    done: [],
    items: itemsOf(tree.subs),
    report: opts.report,
    createdAt: Date.now(),
  };
  save(top, stream);
  say(
    `stream ${id} for ${tree.ref ?? tree.issue}: ${tree.subs.filter((s) => s.open).length} sub-issues, into ${branch}`,
  );
  return advance(api, standards, top, say);
}

// Puts a finished step's branch into the stream branch and pushes it; the step's pull request is then merged.
function merge(top: string, stream: LocalStream, run: LocalRun): void {
  runGit(top, 'fetch', '--quiet', 'origin', stream.branch);
  if (runTryGit(top, 'merge-base', '--is-ancestor', run.branch, `origin/${stream.branch}`) !== null) return;
  runGit(top, 'switch', '--quiet', '-C', stream.branch, `origin/${stream.branch}`);
  if (runTryGit(top, 'merge', '--ff-only', '--quiet', run.branch) === null)
    runGit(top, 'merge', '--no-edit', '--quiet', run.branch);
  runGit(top, 'push', '--quiet', 'origin', `HEAD:refs/heads/${stream.branch}`);
}

// Moves the stream on as far as it can by itself. Returns true when it laid out a new run, whose first step is next.
// `accept`: merge the paused step's branch as it now is, because the person has put it right.
export async function advance(
  api: StreamApi,
  standards: Standards,
  directory: string,
  say: (line: string) => void,
  accept = false,
): Promise<boolean> {
  const top = cloneTop(directory);
  const stream = readStream(top);
  if (!stream) return false;
  if (stream.state === 'done') {
    await tell(api, stream, say);
    return false;
  }
  if (stream.current) {
    const run = readRun(top);
    if (!run || run.id !== stream.current.jobId)
      throw new Error(
        `the stream is at ${stream.current.issueId}, and its run is not the one in this clone: give the stream up with flask run --stop`,
      );
    if (run.node) return false;
    const issueId = stream.current.issueId;
    runTryGit(top, 'fetch', '--quiet', 'origin', stream.branch);
    const commits = Number(runTryGit(top, 'rev-list', '--count', `origin/${stream.branch}..${run.branch}`) ?? 0);
    const mergedByHand = stream.state === 'paused' && Boolean(run.published?.pushed) && commits === 0;
    if (run.outcome !== 'unchanged' && !mergedByHand && !(run.outcome === 'ready' || accept)) {
      stream.state = 'paused';
      stream.note = `${named(stream, issueId)} ended "${run.outcome}"`;
      save(top, stream);
      await tell(api, stream, say);
      say(
        `The stream is paused: ${stream.note}. Put ${run.branch} right and commit, then: flask next --accept (or give it up: flask run --stop)`,
      );
      return false;
    }
    if (run.outcome !== 'unchanged' && !mergedByHand) {
      merge(top, stream, run);
      say(`${named(stream, issueId)}: merged into ${stream.branch}`);
    }
    await closeIssue(
      api,
      top,
      stream,
      issueId,
      run.outcome === 'unchanged'
        ? 'Nothing needed to change.'
        : `Built in the stream ${stream.id}, merged into \`${stream.branch}\`.`,
      say,
    );
    const title = stream.items.find((i) => i.issueId === issueId)?.title ?? issueId;
    stream.done.push({
      issueId,
      title,
      jobId: run.id,
      ...(run.published?.prUrl ? { prUrl: run.published.prUrl } : {}),
    });
    stream.current = undefined;
    stream.state = 'running';
    stream.note = undefined;
    save(top, stream);
  }

  const tree = (await api.issueTree(stream.projectId, asked(stream.issueId))) as Tree;
  stream.items = itemsOf(tree.subs);
  const built = stream.done.map((d) => d.issueId);
  const left = tree.subs.filter((s) => s.open && !built.includes(s.id));
  const waiting = new Set(left.map((s) => s.id));
  const next = left.find((s) => !s.blockedBy.some((b) => waiting.has(b)));
  if (tree.refused || (left.length && !next)) {
    stream.state = 'paused';
    stream.note =
      tree.refused ??
      `every sub-issue left is blocked by another one left (${left.map((s) => s.ref ?? s.id).join(', ')})`;
    save(top, stream);
    await tell(api, stream, say);
    say(`The stream is paused: ${stream.note}. Put the sub-issues right, then: flask next`);
    return false;
  }
  if (!next) return finish(api, top, stream, say);

  const run = startRun(standards, {
    directory: top,
    task: `${next.text}\n\n---\nThis is one step of a larger feature, "${stream.title}". The earlier steps are already in the branch you start from. Do only this step. The feature's description follows as background:\n\n${tree.body}`,
    pipeline: next.pipeline ?? stream.pipeline,
    project: stream.projectId,
    baseBranch: stream.branch,
    issue: next.id,
    closes: next.closes,
    report: stream.report,
    step: `${stream.done.length + 1}/${stream.done.length + left.length}`,
  });
  stream.current = { issueId: next.id, jobId: run.id };
  stream.state = 'running';
  stream.note = undefined;
  save(top, stream);
  await tell(api, stream, say);
  say(
    `\n=== ${next.ref ?? next.id} ${next.title} (${stream.done.length + 1} of ${stream.done.length + left.length}) ===`,
  );
  return true;
}

async function finish(api: StreamApi, top: string, stream: LocalStream, say: (line: string) => void): Promise<boolean> {
  if (stream.done.some((d) => d.prUrl) && !stream.prUrl) {
    const closes = stream.closes ?? (stream.issueId.includes('#') ? `Closes #${asked(stream.issueId)}` : undefined);
    const body = [
      ...(closes ? [closes, ''] : []),
      `Built one sub-issue at a time on a developer's machine (stream \`${stream.id}\`):`,
      ...stream.done.map(
        (d) => `- ${named(stream, d.issueId)} ${d.title}${d.prUrl ? ` (${d.prUrl})` : ' (nothing to change)'}`,
      ),
    ].join('\n');
    try {
      stream.prUrl = stream.report
        ? (
            (await api.openLocalPullRequest(stream.id, {
              taskId: stream.id,
              project: stream.projectId,
              branch: stream.branch,
              baseBranch: stream.baseBranch,
              title: stream.title,
              body,
            })) as { url: string }
          ).url
        : gh(top, [
            'pr',
            'create',
            '--base',
            stream.baseBranch,
            '--head',
            stream.branch,
            '--title',
            stream.title,
            '--body',
            body,
          ])
            .split('\n')
            .at(-1);
    } catch (e) {
      say(
        `(the final pull request could not be opened: ${(e as Error).message.slice(0, 300)}. Run flask next to try again, or: gh pr create --base ${stream.baseBranch} --head ${stream.branch} --fill)`,
      );
      save(top, stream);
      return false;
    }
  }
  stream.state = 'done';
  save(top, stream);
  await tell(api, stream, say);
  say(
    stream.prUrl
      ? `\nAll sub-issues are built. Review the whole feature: ${stream.prUrl}`
      : '\nAll sub-issues are done, and none needed a change.',
  );
  return false;
}

// Gives the stream up, keeping its branch and what was merged into it.
export async function stopStream(api: StreamApi, directory: string, say: (line: string) => void): Promise<void> {
  const top = cloneTop(directory);
  const stream = readStream(top);
  if (!stream || stream.state === 'done') return;
  stream.state = 'done';
  stream.current = undefined;
  stream.note = 'given up by the person';
  save(top, stream);
  await tell(api, stream, say);
  say(`stream ${stream.id} given up; ${stream.branch} keeps what was merged into it`);
}
