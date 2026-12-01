// What a client can ask of a Faber server, and its implementation over the REST API.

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
  // The agent steps of the pipeline you run yourself.
  mine?: string[];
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
  followUp(jobId: string, message: string, mine?: string[]): Promise<unknown>;
  // Whether a job's pull request can be merged, with the link where the person confirms. No client
  // can merge by itself.
  mergePlan(jobId: string): Promise<unknown>;
  retry(jobId: string): Promise<unknown>;
  // The files a job produced; with a path, that file's content.
  artifacts(jobId: string, path?: string): Promise<unknown>;
  // The step of a job waiting for a person, and giving it up.
  stage(jobId: string): Promise<unknown>;
  release(jobId: string): Promise<unknown>;
  // Has Faber run the waiting step instead.
  handToFaber(jobId: string, note?: string): Promise<unknown>;
  // A message into the agent Faber is running now.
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

// Where the person confirms a merge: the dashboard, which asks for their sign-in. Only offered when
// nothing stands in the way.
export const withConfirmLink = <T extends { jobId: string; blockers: string[] }>(plan: T, base: string): T & { confirmUrl?: string } =>
  plan.blockers.length ? plan : { ...plan, confirmUrl: `${base.replace(/\/+$/, '')}/?merge=${encodeURIComponent(plan.jobId)}` };

export class RestApi implements FactoryApi {
  constructor(
    private readonly url: string,
    private readonly token?: string,
  ) {}

  private async call(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, timeoutMs = 60_000): Promise<unknown> {
    if (!this.url) throw new ApiError('not signed in: run "faber login <your company\'s Faber address>"', 0);
    let res: Response;
    try {
      res = await fetch(`${this.url.replace(/\/+$/, '')}/v1${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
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
  // Work on a timetable. Only listing and pausing: running and resuming are done in the dashboard.
  automations = (page = 1) => this.call('GET', `/automations?page=${page}`);
  pauseAutomation = (id: string) => this.call('POST', `/automations/${encodeURIComponent(id)}/pause`);
  // Ends a browser sign-in on the server.
  endLogin = () => this.call('DELETE', '/cli-session');
  projects = () => this.call('GET', '/projects');
  delegate = (input: DelegateInput) => this.call('POST', '/jobs', input);
  pipelines = async () => {
    const all = (await this.call('GET', '/pipelines')) as Array<{ choosable?: boolean }>;
    return all.filter((p) => p.choosable);
  };
  list = () => this.call('GET', '/jobs');
  status = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}`);
  result = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/result`);
  cancel = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/cancel`);
  checkout = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/checkout`);
  stop = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/stop`);
  followUp = (jobId: string, message: string, mine?: string[]) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/followup`, { message, ...(mine?.length ? { mine } : {}) });
  mergePlan = async (jobId: string) => withConfirmLink((await this.call('GET', `/jobs/${encodeURIComponent(jobId)}/merge`)) as { jobId: string; blockers: string[] }, this.url);
  stage = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/stage`);
  release = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/release`);
  // Taking and handing back a step need your clone, so only this client does them.
  // Taking over a running step waits for its agent to stop and its work to be saved.
  take = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/take`, undefined, 150_000);
  // A message waits for the agent to take it in.
  sendMessage = (jobId: string, text: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/message`, { text }, 90_000);
  conversation = (jobId: string) => this.call('GET', `/jobs/${encodeURIComponent(jobId)}/conversation`);
  progress = (jobId: string, report: unknown) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/progress`, report, 5000);
  handToFaber = (jobId: string, note?: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/hand-to-faber`, { note: note ?? '' });
  submit = (jobId: string, body: { outcome: string; summary: string; sha?: string; output?: string; keepProtected?: boolean }) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/submit`, body);
  retry = (jobId: string) => this.call('POST', `/jobs/${encodeURIComponent(jobId)}/retry`);
  artifacts = (jobId: string, path?: string) =>
    this.call('GET', `/jobs/${encodeURIComponent(jobId)}/artifacts${path ? `/${path.split('/').map(encodeURIComponent).join('/')}` : ''}`);
}
