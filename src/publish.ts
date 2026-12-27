// What a local run does to the repository when it ends, as a run on OpenFlask's servers does: the standards say,
// for each way of ending, whether the branch is pushed and a pull request opened (ready and taken-over do both).
// The branch is pushed with the person's own access. The pull request is opened by OpenFlask when the run is reported,
// so that OpenFlask follows it to its merge; otherwise with the GitHub command line, `gh`, where there is one.
import { execFileSync } from 'node:child_process';
import type { RestApi } from './api';
import { onPath } from './agents';
import { cloneTop, commitsOf, readRun, runGit, runTryGit, saveRunFile, type LocalRun } from './run';
import type { Standards } from './standards';

// What the pull request says: what was asked, how it went, and what the review said.
function body(run: LocalRun): string {
  const steps = run.history.map(
    (h) =>
      `- ${h.node}${h.visit > 1 ? ` (round ${h.visit})` : ''}: ${h.outcome}${h.summary ? `: ${h.summary.split('\n')[0].slice(0, 200)}` : ''}`,
  );
  // The tracker's own words, as OpenFlask gave them. Without them only a GitHub issue can be closed from here: by
  // number for one of the same repository.
  const line =
    run.closes ??
    (run.issue?.includes('#')
      ? `Closes ${run.repo && run.issue.toLowerCase().startsWith(`${run.repo.toLowerCase()}#`) ? run.issue.slice(run.issue.indexOf('#')) : run.issue}`
      : undefined);
  const closes = line ? [line, ''] : [];
  return [
    ...closes,
    `Built on a developer's machine with OpenFlask's "${run.pipelineName}" pipeline (local run \`${run.id}\`, task \`${run.taskId}\`).`,
    '',
    run.task,
    '',
    '## Steps',
    ...steps,
  ].join('\n');
}

export function openPullRequest(top: string, branch: string): string | undefined {
  try {
    const found = execFileSync('gh', ['pr', 'view', branch, '--json', 'url,state'], { cwd: top, stdio: 'pipe' });
    const pr = JSON.parse(found.toString()) as { url: string; state: string };
    return pr.state === 'OPEN' ? pr.url : undefined;
  } catch {
    return undefined;
  }
}

// What its way of ending does with the branch, and whether there is a commit to do it with.
function effectOf(top: string, run: LocalRun, standards: Standards | null): { push: boolean; pr: boolean } {
  // Standards kept before endings were sent: the two that publish do, as on the server.
  const effect = standards?.outcomes?.[run.outcome ?? ''] ?? {
    push: ['ready', 'taken-over', 'blocked'].includes(run.outcome ?? ''),
    pr: ['ready', 'taken-over'].includes(run.outcome ?? ''),
  };
  return effect.push && commitsOf(top, run) ? effect : { push: false, pr: false };
}

export async function publish(
  api: Pick<RestApi, 'openLocalPullRequest'>,
  directory: string,
  standards: Standards | null,
): Promise<LocalRun | null> {
  const top = cloneTop(directory);
  const run = readRun(top);
  if (!run || run.node || run.published || run.readOnly || !run.outcome) return run;
  const effect = effectOf(top, run, standards);
  if (!effect.push) {
    run.published = { pushed: false };
    saveRunFile(top, run);
    return run;
  }
  try {
    runGit(top, 'push', '--quiet', '-u', 'origin', `${run.branch}:refs/heads/${run.branch}`);
  } catch (e) {
    run.published = { pushed: false, note: `the branch could not be pushed: ${(e as Error).message}` };
    saveRunFile(top, run);
    return run;
  }
  let prUrl: string | undefined;
  let note: string | undefined;
  if (effect.pr) {
    const title =
      `${run.outcome === 'taken-over' ? '[handoff] ' : ''}${runTryGit(top, 'log', '--reverse', '--format=%s', `origin/${run.baseBranch}..${run.branch}`)?.split('\n')[0] || run.task.split('\n')[0]}`.slice(
        0,
        200,
      );
    if (run.report) {
      try {
        prUrl = (
          (await api.openLocalPullRequest(run.id, {
            taskId: run.taskId,
            project: run.project,
            branch: run.branch,
            baseBranch: run.baseBranch,
            title,
            body: body(run),
            ...(run.issue ? { issue: run.issue } : {}),
          })) as { url: string }
        ).url;
      } catch (e) {
        note = `OpenFlask could not open the pull request (${(e as Error).message})`;
      }
    }
    // A follow-up's branch may have its pull request already, as on the server.
    if (!prUrl && onPath('gh', process.env)) prUrl = openPullRequest(top, run.branch);
    if (prUrl) note = undefined;
    else if (onPath('gh', process.env)) {
      try {
        prUrl = execFileSync(
          'gh',
          ['pr', 'create', '--base', run.baseBranch, '--head', run.branch, '--title', title, '--body', body(run)],
          { cwd: top, stdio: 'pipe' },
        )
          .toString()
          .trim()
          .split('\n')
          .at(-1);
        note = undefined;
      } catch (e) {
        note = `${note ? `${note}; ` : ''}gh could not open it (${((e as { stderr?: Buffer }).stderr?.toString().trim() || (e as Error).message).slice(0, 200)})`;
      }
    } else if (!prUrl) note = `${note ? `${note}; ` : ''}there is no gh command to open it with`;
  }
  run.published = { pushed: true, ...(prUrl ? { prUrl } : {}), ...(note ? { note } : {}) };
  saveRunFile(top, run);
  return run;
}
