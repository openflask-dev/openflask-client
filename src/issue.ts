// An issue as the task of a run here: its title, description and comments, read from OpenFlask, or with the
// GitHub command line (`gh`) when OpenFlask cannot give it.
import { execFileSync } from 'node:child_process';
import type { RestApi } from './api';
import { onPath } from './agents';
import { remoteRepo } from './checkout';
import { cloneTop, repositoryOf } from './run';
import type { Standards } from './standards';

export interface Issue {
  // The tracker's own id (`owner/repo#number` on GitHub).
  id: string;
  // How a person names it (`owner/repo#12`, `ENG-12`).
  ref?: string;
  // The line a pull request carries so that merging it finishes the issue, as OpenFlask's tracker words it.
  closes?: string;
  text: string;
}

// The issue a task says it is about, when it opens by saying so ("Fix issue #61: ...", "resolve #7"). An issue only
// mentioned further on is not taken, so that nothing is closed that was merely referred to.
const OPENING = /^\s*(?:fix(?:es)?|resolves?|closes?|implement)\s+(?:the\s+)?(?:(?:github|linear)\s+)?/i;
export const issueNamedIn = (task: string): string | undefined => {
  const opening = OPENING.exec(task);
  if (!opening) return undefined;
  const rest = task.slice(opening[0].length);
  // A number needs "issue", "bug" or "#"; a key such as ENG-12 (in capitals) names itself.
  return (
    /^(?:(?:issue|bug)\s+#?|#)(\d+)\b/i.exec(rest)?.[1] ??
    /^(?:(?:[Ii]ssue|[Bb]ug)\s+)?([A-Z][A-Z0-9]{0,9}-\d+)\b/.exec(rest)?.[1]
  );
};

const compose = (title: string, body: string, comments: string[]): string =>
  [title, body, ...comments].filter(Boolean).join('\n\n').trim();

export async function readIssue(
  api: Pick<RestApi, 'issue'>,
  standards: Standards,
  directory: string,
  wanted: string,
  project?: string,
): Promise<Issue> {
  const repo = repositoryOf(cloneTop(directory), standards, project);
  const name = remoteRepo(repo.repoUrl);
  const number = /^(?:[\w.-]+\/[\w.-]+)?#?(\d+)$/.exec(wanted.trim())?.[1];
  // The number alone goes into the address: the repository is the clone's.
  const ask = number ?? wanted.trim();
  try {
    const found = (await api.issue(repo.id, ask)) as {
      issue: string;
      ref?: string;
      closes?: string;
      title: string;
      body: string;
      comments?: string[];
    };
    return {
      id: found.issue,
      ...(found.ref ? { ref: found.ref } : {}),
      ...(found.closes ? { closes: found.closes } : {}),
      text: compose(found.title, found.body, found.comments ?? []),
    };
  } catch (e) {
    if (!number || !name || !onPath('gh', process.env))
      throw new Error(`issue ${wanted} could not be read: ${(e as Error).message}`);
    const out = execFileSync('gh', ['issue', 'view', number, '-R', name, '--json', 'title,body,comments'], {
      stdio: 'pipe',
    }).toString();
    const found = JSON.parse(out) as { title: string; body: string; comments: Array<{ body: string }> };
    return {
      id: `${name}#${number}`,
      text: compose(
        found.title,
        found.body,
        found.comments.map((c) => c.body),
      ),
    };
  }
}
