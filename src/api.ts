// What a client can ask of an OpenFlask server, and its implementation over the REST API.

export interface DelegateInput {
  project: string;
  prompt: string;
  pipeline?: string;
  baseBranch?: string;
  issue?: string;
  // A branch of your own to check.
  branch?: string;
  // A branch of the caller's own to finish.
  continue?: string;
  // When to start, instead of now: a time that says its zone (2026-12-03T16:00:00+01:00), or a length of time from
  // now (15m, 2h, 1h30m). Not both. It waits in the Queue until then.
  startAt?: string | number;
  startIn?: string;
}

// When a waiting start should start instead.
export interface StartWhen {
  startAt?: string | number;
  startIn?: string;
}

export interface FactoryApi {
  projects(): Promise<unknown>;
  pipelines(): Promise<unknown>;
  delegate(input: DelegateInput): Promise<unknown>;
  list(): Promise<unknown>;
  status(jobId: string): Promise<unknown>;
  result(jobId: string): Promise<unknown>;
  cancel(jobId: string): Promise<unknown>;
  stop(jobId: string): Promise<unknown>;
  checkout(jobId: string): Promise<unknown>;
  // The task the job belongs to: its state, its pull request, every run and what can be done next.
  task(jobId: string): Promise<unknown>;
  // Work streams: a parent issue built sub-issue by sub-issue into one pull request.
  streams(): Promise<unknown>;
  startStream(project: string, issue: string): Promise<unknown>;
  // The Queue: starts waiting for their time, and any that could not start.
  queue(): Promise<unknown>;
  cancelScheduled(id: string): Promise<unknown>;
  moveScheduled(id: string, when: StartWhen): Promise<unknown>;
  startScheduledNow(id: string): Promise<unknown>;
  followUp(jobId: string, message: string): Promise<unknown>;
  // Merges the job's pull request: asking is the decision, nothing asks again.
  merge(jobId: string, how?: string): Promise<unknown>;
  retry(jobId: string): Promise<unknown>;
  // The files a job produced; with a path, that file's content.
  artifacts(jobId: string, path?: string): Promise<unknown>;
  // A message into the agent OpenFlask is running now.
  sendMessage(jobId: string, text: string): Promise<unknown>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class RestApi implements FactoryApi {
  constructor(
    private readonly url: string,
    private readonly token?: string,
  ) {}

  private async call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    timeoutMs = 60_000,
  ): Promise<unknown> {
    if (!this.url) throw new ApiError('not signed in: run "flask login <your company\'s OpenFlask address>"', 0);
    let res: Response;
    try {
      res = await fetch(`${this.url.replace(/\/+$/, '')}/v1${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        // oxlint-disable-next-line unicorn/no-invalid-fetch-options -- body is undefined for a GET
        body: body ? JSON.stringify(body) : undefined,
        // A redirect would send the token somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ApiError(`cannot reach the factory at ${this.url}: ${(e as Error).message}`, 0);
    }
    const text = await res.text();
    const isJson = res.headers.get('content-type')?.includes('application/json');
    if (!res.ok) {
      const message = isJson ? (JSON.parse(text) as { error?: string }).error : text.slice(0, 200);
      throw new ApiError(message || `request failed (${res.status})`, res.status);
    }
    return isJson ? JSON.parse(text) : text;
  }

  me = () => this.call('GET', '/me');
  // The company's standards, for running pipelines on this machine. Short wait: a copy is kept here.
  standards = (timeoutMs = 60_000) => this.call('GET', '/standards', undefined, timeoutMs);
  // What happened in a run on this machine, for OpenFlask's record of it.
  // Opens the pull request of a run on this machine, from the branch it pushed; OpenFlask then follows it.
  openLocalPullRequest = (id: string, body: unknown) =>
    this.call('POST', `/local-runs/${encodeURIComponent(id)}/pull-request`, body, 30_000);
  // Hands a run on this machine to OpenFlask, which carries it on at its step.
  handOverLocalRun = (id: string, body: unknown) =>
    this.call('POST', `/local-runs/${encodeURIComponent(id)}/hand-over`, body, 120_000);
  // Stops a running job so that it is carried on here.
  pull = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/pull`);
  reportLocalRun = (id: string, run: unknown, events: unknown[], timeoutMs = 60_000) =>
    this.call('POST', `/local-runs/${encodeURIComponent(id)}/events`, { run, events }, timeoutMs);
  streams = () => this.call('GET', '/streams');
  startStream = (project: string, issue: string) => this.call('POST', '/streams', { project, issue });
  // Work on a timetable. Only listing and pausing: running and resuming are done in the dashboard.
  schedules = (page = 1) => this.call('GET', `/schedules?page=${page}`);
  pauseSchedule = (id: string) => this.call('POST', `/schedules/${encodeURIComponent(id)}/pause`);
  // Ends a browser sign-in on the server.
  endLogin = () => this.call('DELETE', '/cli-session');
  projects = () => this.call('GET', '/projects');
  delegate = (input: DelegateInput) => this.call('POST', '/jobs', input);
  pipelines = async () => {
    const all = (await this.call('GET', '/pipelines')) as Array<{ choosable?: boolean }>;
    return all.filter((p) => p.choosable);
  };
  // An issue of a repository, with its comments, as the task of a run here.
  issue = (project: string, issue: string) =>
    this.call('GET', `/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(issue)}`, undefined, 15_000);
  // A parent issue with its sub-issues, and what is told of a stream run here.
  issueTree = (project: string, issue: string) =>
    this.call('GET', `/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(issue)}/sub-issues`);
  reportLocalStream = (stream: unknown) => this.call('POST', '/local-streams', stream, 15_000);
  // Marks a stream's step finished in the tracker, saying why.
  finishIssue = (project: string, issue: string, comment: string) =>
    this.call(
      'POST',
      `/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(issue)}/finish`,
      { comment },
      15_000,
    );
  list = () => this.call('GET', '/jobs');
  status = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}`);
  result = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/result`);
  cancel = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/cancel`);
  checkout = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/checkout`);
  task = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/task`);
  queue = () => this.call('GET', '/jobs/queue');
  cancelScheduled = (id: string) => this.call('POST', `/jobs/scheduled/${encodeURIComponent(id)}/cancel`);
  moveScheduled = (id: string, when: StartWhen) =>
    this.call('POST', `/jobs/scheduled/${encodeURIComponent(id)}/move`, when);
  startScheduledNow = (id: string) => this.call('POST', `/jobs/scheduled/${encodeURIComponent(id)}/start-now`);
  stop = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/stop`);
  followUp = (jobId: string, message: string) =>
    this.call('POST', `/jobs/${encodeURIComponent(jobId)}/followup`, { message });
  merge = (jobId: string, how?: string) =>
    this.call('POST', `/jobs/${encodeURIComponent(jobId)}/merge`, how ? { request: how } : {});
  // Taking and handing back a step need your clone, so only this client does them.
  // Taking over a running step waits for its agent to stop and its work to be saved.
  // A message waits for the agent to take it in.
  sendMessage = (jobId: string, text: string) =>
    this.call('POST', `/jobs/${encodeURIComponent(jobId)}/message`, { text }, 90_000);
  conversation = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/conversation`);
  retry = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/retry`);
  artifacts = (jobId: string, path?: string) =>
    this.call(
      'GET',
      `/jobs/${encodeURIComponent(jobId)}/artifacts${path ? `/${path.split('/').map(encodeURIComponent).join('/')}` : ''}`,
    );
}
