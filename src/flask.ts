#!/usr/bin/env node
// The client for developers: delegate and follow factory jobs from anywhere, with only a URL and
// a token. `flask mcp` serves the same operations to any MCP-capable agent over stdio.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { RestApi } from './api';
import { checkoutHere, type CheckoutInfo } from './checkout';
import { waitForJob } from './wait';
import { loadConfig, removeConfig, saveConfig, type ClientConfig } from './config';
import { describe, doctor, refreshSubagents, setup } from './doctor';
import { giveToFlask } from './finish';
import { atToIso } from './when';
import { watchJob } from './watch';
import { cachedStandards, loadStandards } from './standards';
import { flush, queue } from './outbox';
import { pull } from './handover';
import { publish } from './publish';
import { headline, news, roundOf, route } from './overview';
import { hearsHere, hostOf, keepForPerson, showsPerson } from './auto';
import { worktree } from './worktree';
import { heardFrom, question, withPerson } from './together';
import { issueNamedIn, readIssue } from './issue';
import { advance, readStream, startStream, stopStream } from './localStream';
import {
  done as stepDone,
  next as nextStep,
  readRun,
  cloneTop,
  startRun,
  saveRunFile,
  stopRun,
  personStep,
  type LocalRun,
  type Step,
} from './run';
import { browserLogin, openBrowser, signInOffered } from './login';
import { registerTools } from './tools';
import { projectCommand } from './project';

const USAGE = `usage:
  flask setup [url] [agent...]      the first start on a computer: sign in, get the company's pipelines and connect your
                                    coding agents (opencode, claude, codex, cursor)
  flask login [url]                 only sign in, through your browser
  flask login <url> --token         use a token made in the dashboard instead (CI, no browser)
  flask logout | whoami
  flask init                        turn OpenFlask on in the clone you are in: from then on Claude Code does
                                    every change there as a run on this machine, without being asked
  flask worktree [name] [--agent claude|codex|opencode] [--task "<what to do>"]
                                    a session in a new worktree, made by your agent's own feature
  flask init --list | --remove      the projects set up, or take this one out
  flask uninstall                   take OpenFlask's hooks out of Claude Code
  flask off | on                    pause it in this clone, and turn it on again
  flask cap [quality|reasoning <low|medium|high|very-high>]
                                    never run a phase here above this, whatever is asked (off unless set)
  flask cap reset [quality|reasoning]
                                    take a cap, or both, away
  flask doctor [--json]             what is set up and what is missing
  flask projects
  flask start <project> "<task>" [--pipeline <id>] [--base <branch>] [--issue <id>] [--fresh]
              [--in <15m> | --at <16:00>]
                                    from this clone: work of yours committed here is finished by
                                    OpenFlask, with none it is a new job. --fresh: leave your work out.
                                    --in / --at: start later (it waits in the Queue)
  flask stream <project> <issue>   build a parent issue's sub-issues one by one into one pull request
  flask streams                    how they are going
  flask queue                       what is waiting for its time
  flask unschedule <id>             take back a start that is waiting
  flask reschedule <id> --in <15m> | --at <16:00>
                                    change when it starts
  flask finish <project> "<what is left>" [--base <branch>]
                                    the same, but only to finish what you committed here
  flask watch <job>                 follow what OpenFlask's agent says and does
  flask say <job> "<message>"       send a message to the agent OpenFlask is running
  flask verify <project> <branch> "<what it does>" [--base <branch>] [--issue <id>]
                                    check a branch you pushed; "retry" checks it again
  flask list | status <job> | result <job> | retry <job> | cancel <job>
  flask wait <job>                  wait until it ends
  flask checkout <job> [--print]    get its branch into the clone you are in
  flask followup <job> "<message>"
                                    more work on the same branch and PR
  flask stop <job>                  end the run, keep the work
  flask merge <job> [--how <request>]
                                    merge its pull request; asking is the decision
  flask artifacts <job> [path]
  flask schedules                 work on a timetable that you can see
  flask schedules pause <id>      stop it; run and resume are done in the dashboard
  flask mcp                         MCP server over stdio

Running a pipeline on this machine (your own agent and model, the company's pipelines):
  flask run "<task>" [--issue <id>] [--pipeline <id>] [--project <id>] [--base <branch>]
            [--local] [--report | --no-report]
                                    start it in the clone you are in, on a branch of its own
  flask run --stream <issue>        a parent issue's sub-issues one by one, into one pull request
  flask next [--accept]             run the checks and say what the next step is; --accept merges a paused
                                    stream step as you have put it right
  flask done <outcome> ["<summary>"] [--commit "<message>"]
                                    the step in hand is finished
  flask ask | approve ["<adjustment>"] | revise "<what to change>"
                                    in a phase you take part in: the agent shows you, and goes on by your answer
  flask run --stop                  end the run here, keeping the branch
  flask finish <project> "<what is left>"
                                    in a run here: OpenFlask carries it on at its step
  flask pull <job>                  stop a job on OpenFlask and carry it on here
  flask standards [refresh]         the pipelines and agents kept on this machine
  flask reporting [on|off]          whether local runs are reported to OpenFlask (now: on unless off)

OPENFLASK_URL and OPENFLASK_TOKEN override what login saved. BROWSER names the
browser to open.`;

const print = (value: unknown) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

async function readToken(): Promise<string> {
  const typed = Boolean(process.stdin.isTTY);
  if (typed) process.stderr.write('Paste your token (create one under Account in the dashboard; it is not shown): ');
  // What is typed goes nowhere, so the token does not stay on the screen.
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: typed ? nowhere : undefined, terminal: typed });
  for await (const line of rl) {
    rl.close();
    if (typed) process.stderr.write('\n');
    return line.trim();
  }
  return '';
}

// Splits `--name value` options from the positional arguments.
function options(args: string[], names: string[]): { rest: string[]; flags: Record<string, string> } {
  const rest: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i].startsWith('--') ? args[i].slice(2) : '';
    if (names.includes(name)) {
      if (args[i + 1] === undefined) throw new Error(`--${name} needs a value`);
      flags[name] = args[++i];
    } else rest.push(args[i]);
  }
  return { rest, flags };
}

function latest(): RestApi {
  return new Proxy({} as RestApi, {
    get:
      (_target, name) =>
      (...args: unknown[]) => {
        const { url, token } = loadConfig();
        const api = new RestApi(url, token) as unknown as Record<string | symbol, (...a: unknown[]) => unknown>;
        return api[name](...args);
      },
  });
}

// OpenFlask is told what the run did, when it is reported; while it cannot be reached, that waits here.
async function reported(api: RestApi, run: LocalRun): Promise<LocalRun> {
  // Ended: its branch is pushed and its pull request opened, as the way it ended says.
  if (!run.node && !run.published && run.outcome) {
    const done = await publish(api, process.cwd(), cachedStandards(loadConfig().url)?.standards ?? null);
    if (done?.published) {
      run = done;
      const p = done.published;
      if (p.prUrl) console.log(`Pull request: ${p.prUrl}`);
      else if (p.pushed) console.log(`Pushed ${done.branch}.`);
      if (p.note)
        console.log(
          `(${p.note}. To open it yourself: gh pr create --base ${done.baseBranch} --head ${done.branch} --fill)`,
        );
    }
  }
  queue(run);
  if (!run.report) return run;
  const r = await flush(api);
  if (r.error)
    console.error(
      `(OpenFlask could not be told yet: ${r.error}. It is kept on this machine and sent with your next flask run, next or done.)`,
    );
  return run;
}

// A step is reported and shown. A run that ended is published first, so that what is shown says what became of it.
async function told(api: RestApi, step: Step): Promise<LocalRun> {
  if (step.kind === 'ended') return showStep({ ...step, run: await reported(api, step.run) });
  const run = showStep(step);
  await reported(api, run);
  return run;
}

// A run that was a stream's step has ended: the stream moves on, to its next sub-issue or its end.
async function onward(api: RestApi, run: LocalRun, accept = false): Promise<void> {
  const stream = readStream(cloneTop(process.cwd()));
  if (!stream || stream.state === 'done' || run.node || (stream.current && stream.current.jobId !== run.id)) return;
  const standards = cachedStandards(loadConfig().url)?.standards;
  if (!standards) throw new Error('no standards on this machine: run "flask standards refresh"');
  if (await advance(api, standards, process.cwd(), console.log, accept)) {
    await onward(api, await told(api, nextStep(process.cwd(), standards)));
  }
}

// The overview of the run for the person, and what their agent does next. In a terminal the person reads it here; an agent is
// asked to pass it on, since people do not see what its commands print. Returns the run.
function showStep(step: Step): LocalRun {
  const top = cloneTop(process.cwd());
  const run = step.run;
  const text = news(top, step);
  run.shown = run.history.length;
  saveRunFile(top, run);
  if (process.stdout.isTTY) console.log(`\n${text}\n${step.kind === 'ended' ? '' : `\n${then(step)}\n`}`);
  else if (step.kind !== 'ended' && showsPerson(top, process.env)) {
    // An agent at work leaves out what it is asked to say between two commands, so the hook shows this (auto.ts).
    keepForPerson(top, text);
    console.log(`(The person has been shown the overview.)\nNext: ${then(step)}`);
  } else
    console.log(
      `Say what is between the marker lines to the person now, word for word: they do not see this output.\n<<<<<<\n${text}\n>>>>>>\n\nThen: ${then(step)}`,
    );
  return run;
}

// How a phase's subagent is listed on screen.
function phaseLabel(step: Step): string {
  const all = route(step.run);
  const at = all.indexOf(step.node!);
  return `OpenFlask ${at < 0 ? '' : `phase ${at + 1} of ${all.length}: `}${step.node!.display.name}`;
}

// What the agent does after the overview.
function then(step: Step): string {
  if (step.kind === 'ended') return 'stop there.';
  const outcomes = (step.node!.outcomes ?? []).join('|');
  const theirs = withPerson(step.node)
    ? ' When it has ended, run flask ask (the person takes part in this phase: do not go on without them).'
    : '';
  if (step.kind === 'merge')
    return `"${step.node!.id}" merges on GitHub, with the person's own access: push ${step.run.branch}, open or update its pull request, wait for its checks, and merge it (${step.node!.method ?? 'rebase'}). Then: flask done <${outcomes}> "<what happened>"`;
  return `say exactly this line, with nothing added to it: "${headline(step.run, step.node!, step.visit ?? 1, roundOf(step.run, step.node!))}". Then start the subagent "${step.subagent}" with the description "${phaseLabel(step)}" and wait for it (run_in_background: false, and no isolation: it works in this clone), with only this prompt: "Read ${step.file} and do exactly that step." ${step.fallback ? `(If it cannot start because its model is not available, start "${step.fallback}" instead.) ` : ''}(If your agent has no subagents, do the step yourself with a fresh look at the work.) ${theirs || `When it has ended, do not check its work yourself, the next phases do; run (describing the command as "OpenFlask: record the result"), with the outcome it gives: flask done <${outcomes}>${step.node!.commit ? " --commit '<what changed, in one line>'" : ''}`}`;
}

// Whether this run is reported: as said with it, else as set.
const reports = (args: string[], usually: boolean): boolean =>
  args.includes('--report') || (!args.includes('--no-report') && usually);

// The person's part of a phase: showing them, and going on by what they said.
async function togetherCommand(command: string, args: string[], api: RestApi): Promise<boolean> {
  if (command !== 'ask' && command !== 'approve' && command !== 'revise') return false;
  const top = cloneTop(process.cwd());
  const { run, node, visit, state, dir } = personStep(top);
  const standards = cachedStandards(loadConfig().url)?.standards;
  if (!standards) throw new Error('no standards on this machine: run "flask standards refresh"');
  if (command === 'ask') {
    const text = `${question(top, state, dir)}`;
    state.asked = Date.now();
    saveRunFile(top, run);
    console.log(
      `Say what is between the marker lines to the person, word for word, as your whole message. Then stop and wait.\n<<<<<<\n${headline(run, node, visit, 'YOUR TURN')}\n\n${text}\n>>>>>>\n\nWhen they answer: if they agree, flask approve${state.stage === 'build' ? " --commit '<what changed, in one line>'" : " (with any small adjustment they made, in quotes: flask approve '<adjustment>')"}; if they want it different, flask revise '<what they said, in their words>'.`,
    );
    return true;
  }
  // Without the hooks there is nothing to tell their message by.
  if (hearsHere(top, process.env)) heardFrom(top, state, hostOf(process.env)!);
  const { rest, flags } = options(args, ['commit']);
  delete state.asked;
  if (command === 'revise') {
    const said = rest.join(' ').trim();
    if (!said) throw new Error("usage: flask revise '<what the person said>'");
    state.notes.push(said);
  } else if (state.stage === 'propose') {
    state.stage = 'build';
    if (rest.length) state.notes.push(rest.join(' '));
  } else {
    // Nothing is saved first: if the commit fails, their approval still stands to be run again.
    stepDone(process.cwd(), node.outcomes![0], '', { commit: flags.commit, approved: true });
    await onward(api, await told(api, nextStep(process.cwd(), standards)));
    return true;
  }
  saveRunFile(top, run);
  await told(api, nextStep(process.cwd(), standards));
  return true;
}

async function signIn(url: string, withToken: boolean, config: ClientConfig): Promise<void> {
  if (!url) throw new Error("say where your company's OpenFlask is: flask login https://openflask.example.com");
  let token: string | undefined;
  let lasts = '';
  if (withToken) {
    token = await readToken();
    if (!token) throw new Error('no token given');
  } else if ((await signInOffered(url)) === 'browser') {
    const login = await browserLogin(url, (address) => {
      console.log(`Opening your browser to sign in. If it does not open, go to:\n  ${address}`);
      openBrowser(address);
    });
    token = login.token;
    lasts = `\nsigned in until ${login.idleDays} days pass without use, and ${login.maxDays} days at most`;
  }
  const me = (await new RestApi(url, token).me()) as { email?: string } | null;
  const path = saveConfig({ url, token, reporting: config.reporting });
  console.log(`logged in to ${url}${me?.email ? ` as ${me.email}` : ''} (saved in ${path})${lasts}`);
}

// The first start on a computer: the sign-in, the company's pipelines, the coding agents, and what there is to work on. Later
// it only connects an agent that is new here: `flask standards refresh` is what gets new pipelines.
async function setUp(args: string[], before: ClientConfig): Promise<void> {
  const address = args.find((a) => /^https?:\/\//.test(a));
  const withToken = args.includes('--token');
  const names = args.filter((a) => a !== address && !a.startsWith('--'));
  if (address) {
    const signedIn =
      !withToken &&
      before.url === address &&
      (await new RestApi(before.url, before.token).me().then(
        () => true,
        () => false,
      ));
    if (!signedIn) await signIn(address, withToken, before);
  }
  const config = loadConfig();
  if (!config.url) throw new Error("say where your company's OpenFlask is: flask setup https://openflask.example.com");
  const api = new RestApi(config.url, config.token);

  const kept = cachedStandards(config.url);
  const standards =
    kept?.standards ??
    (await loadStandards(api, config.url, { waitMs: 60_000 }).then(
      (got) => got.standards,
      (e: Error) => {
        console.log(`FAILED pipelines: ${e.message}`);
        process.exitCode = 1;
        return null;
      },
    ));
  if (standards && !kept) console.log(`ok     pipelines: ${standards.pipelines.map((p) => p.id).join(', ')}`);

  const results = setup(names, process.env, { standards });
  if (!results.length) console.log('no coding agent found; name one: flask setup opencode|claude|codex|cursor');
  for (const r of results) console.log(`${r.ok ? 'ok    ' : 'FAILED'} ${r.agent}: ${r.detail}`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;

  if (kept) {
    console.log(`
OpenFlask was set up here before, so the pipelines are as they were. To get new ones: flask standards refresh`);
    return;
  }
  const projects = (await api.projects()) as Array<{ id: string }>;
  console.log(
    projects.length
      ? `ok     repositories: ${projects.map((p) => p.id).join(', ')}`
      : 'none   repositories: ask for access to one on its host (GitHub), and check your account in the dashboard',
  );
  if (results.length) console.log('\nRestart your coding agent to see the OpenFlask tools.');
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  // Asking for help does nothing else, whatever command it is asked of.
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
  const config = loadConfig();
  // `flask mcp` runs for as long as the agent does, so it reads the sign-in at each call: signing
  // in again takes effect without restarting the agent.
  const api = command === 'mcp' ? latest() : new RestApi(config.url, config.token);
  const job = (): string => {
    if (!args[0]) throw new Error('missing job id');
    return args[0];
  };

  if (await projectCommand(command ?? '', args, api, config.url)) return;
  if (await togetherCommand(command ?? '', args, api)) return;
  if (command === 'worktree') {
    const { rest, flags } = options(args, ['agent', 'task']);
    return worktree({ name: rest[0], agent: flags.agent, task: flags.task }, process.env);
  }

  switch (command) {
    case 'login':
      return signIn(args.find((a) => !a.startsWith('--')) ?? config.url, args.includes('--token'), config);
    case 'standards': {
      const kept = args[0] === 'refresh' ? null : cachedStandards(config.url);
      const got = kept
        ? { standards: kept.standards, fresh: false, fetchedAt: kept.fetchedAt }
        : await loadStandards(api, config.url, { waitMs: 60_000 });
      const s = got.standards;
      console.log(
        `${got.fresh ? 'fetched' : 'kept'} ${new Date(got.fetchedAt).toLocaleString()} from ${config.url} (version ${s.version})`,
      );
      for (const p of s.pipelines) console.log(`  ${p.id.padEnd(16)} ${p.name}${p.useWhen ? ` - ${p.useWhen}` : ''}`);
      console.log(`agents: ${s.agents.map((r) => r.id).join(', ')}
repositories: ${s.repositories.map((r) => r.id).join(', ')}`);
      if (got.fresh) for (const line of refreshSubagents(s)) console.log(line);
      return;
    }
    case 'reporting': {
      if (args[0] !== 'on' && args[0] !== 'off') {
        console.log(`reporting is ${config.reporting ? 'on: local runs show in OpenFlask' : 'off: local runs send nothing'}
  flask reporting on|off`);
        return;
      }
      saveConfig({ url: config.url, token: config.token, reporting: args[0] === 'on' });
      console.log(
        args[0] === 'on'
          ? 'reporting on: local runs show in OpenFlask, and wait on this machine while it cannot be reached'
          : 'reporting off: local runs send nothing to OpenFlask',
      );
      return;
    }
    case 'run': {
      if (args.includes('--stop')) {
        const stopped = stopRun(process.cwd());
        console.log(`run ${stopped.id} stopped at its last step; ${stopped.branch} keeps what was done`);
        await stopStream(api, process.cwd(), console.log);
        await reported(api, stopped);
        return;
      }
      // --local says what run always does, for a command that reads plainly.
      const { rest, flags } = options(
        args.filter((a) => !['--local', '--report', '--no-report'].includes(a)),
        ['pipeline', 'project', 'base', 'issue', 'stream'],
      );
      // A mistyped option must not become the task.
      const unknown = rest.find((a) => a.startsWith('--'));
      if (unknown) throw new Error(`unknown option "${unknown}" for flask run (flask --help lists them)`);
      const said = rest.join(' ').trim();
      if (!said && !flags.issue && !flags.stream)
        throw new Error('usage: flask run "<task>" | --issue <id> | --stream <parent issue> [--pipeline <id>]');
      const got = await loadStandards(api, config.url);
      if (!got.fresh)
        console.error(
          `OpenFlask did not answer (${got.why}): using the standards kept on ${new Date(got.fetchedAt).toLocaleString()}.`,
        );
      const report = reports(args, config.reporting !== false);
      if (flags.stream) {
        if (
          await startStream(
            api,
            got.standards,
            { directory: process.cwd(), issue: flags.stream, project: flags.project, pipeline: flags.pipeline, report },
            console.log,
          )
        ) {
          await onward(api, await told(api, nextStep(process.cwd(), got.standards)));
        }
        return;
      }
      // An issue is the task; words given with it are added to it. A task that opens with "fix issue #61" names its
      // issue too, so that the pull request closes it even when nobody said --issue.
      const named = flags.issue ? undefined : issueNamedIn(said);
      const issue = flags.issue
        ? await readIssue(api, got.standards, process.cwd(), flags.issue, flags.project)
        : named
          ? await readIssue(api, got.standards, process.cwd(), named, flags.project).catch((e: Error) => {
              console.error(`(${e.message}: the run goes on without it, and its pull request will not close it)`);
              return undefined;
            })
          : undefined;
      if (issue) console.log(`issue ${issue.ref ?? issue.id}: its pull request will close it`);
      const task = [issue?.text, said].filter(Boolean).join('\n\n');
      const started = startRun(got.standards, {
        directory: process.cwd(),
        task,
        pipeline: flags.pipeline,
        project: flags.project,
        baseBranch: flags.base,
        issue: issue?.id,
        closes: issue?.closes,
        report,
      });
      if (!report) console.error(`(run ${started.id} is not reported to OpenFlask)`);
      await told(api, nextStep(process.cwd(), got.standards));
      return;
    }
    case 'pull': {
      const id = job();
      const got = await loadStandards(api, config.url);
      const report = reports(args, config.reporting !== false);
      console.log(`stopping job ${id} on OpenFlask and bringing it here...`);
      const run = await pull(api, id, process.cwd(), got.standards, report);
      console.log(`run ${run.id} carries on "${run.pipelineName}" here, on ${run.branch}`);
      await told(api, nextStep(process.cwd(), got.standards));
      return;
    }
    case 'next': {
      const top = cloneTop(process.cwd());
      const run = readRun(top);
      const kept = cachedStandards(config.url);
      if (!kept) throw new Error('no standards on this machine: run "flask standards refresh"');
      const stream = readStream(top);
      if (!run) {
        // A stream with no run yet in hand (it could not start one, say) tries again.
        if (stream && stream.state !== 'done' && (await advance(api, kept.standards, top, console.log)))
          await told(api, nextStep(top, kept.standards));
        else if (!stream) throw new Error('no run in this clone: start one with flask run');
        return;
      }
      const now = await told(api, nextStep(top, kept.standards));
      await onward(api, now, args.includes('--accept'));
      return;
    }
    case 'done': {
      const { rest, flags } = options(args, ['commit']);
      const [outcome, ...words] = rest;
      if (!outcome) throw new Error('usage: flask done <outcome> "<what was done>"');
      const r = stepDone(process.cwd(), outcome, words.join(' '), { commit: flags.commit });
      const kept = cachedStandards(config.url);
      const now = kept ? await told(api, nextStep(process.cwd(), kept.standards)) : await reported(api, r.run);
      await onward(api, now);
      return;
    }
    case 'setup':
      return setUp(args, config);
    case 'doctor': {
      const report = await doctor();
      print(args.includes('--json') ? report : describe(report));
      if (!report.ok) process.exitCode = 1;
      return;
    }
    case 'logout':
      // A browser sign-in is ended on the server too; a server that cannot be reached keeps it
      // until it lapses.
      if (config.token)
        await new RestApi(config.url, config.token)
          .endLogin()
          .catch((e: Error) => console.error(`the server was not told: ${e.message}`));
      removeConfig();
      console.log('logged out');
      return;
    case 'whoami':
      print({ url: config.url, user: await api.me() });
      return;
    case 'projects':
      for (const p of (await api.projects()) as Array<{ id: string; name: string }>)
        console.log(`${p.id.padEnd(24)} ${p.name}`);
      return;
    case 'start':
    case 'finish': {
      const { rest, flags } = options(
        args.filter((x) => x !== '--fresh'),
        ['pipeline', 'base', 'issue', 'in', 'at'],
      );
      const [project, ...words] = rest;
      const prompt = words.join(' ').trim();
      if (!project || !prompt)
        throw new Error(`usage: flask ${command} <project> "<${command === 'start' ? 'task' : 'what is left'}>"`);
      if (flags.in && flags.at) throw new Error('say when with --in or --at, not both');
      const r = await giveToFlask(new RestApi(config.url, config.token), {
        project,
        directory: process.cwd(),
        prompt,
        pipeline: flags.pipeline,
        baseBranch: flags.base,
        issue: flags.issue,
        fresh: args.includes('--fresh'),
        mustFinish: command === 'finish',
        ...(flags.at ? { startAt: atToIso(flags.at) } : {}),
        ...(flags.in ? { startIn: flags.in } : {}),
      });
      console.log(
        `${r.said}\n  job ${r.jobId}${r.pipeline ? ` (${r.pipeline})` : ''}\n  ${r.startsAt ? `flask queue     flask unschedule ${r.jobId}` : `flask wait ${r.jobId}`}`,
      );
      return;
    }
    // Starts that were asked for at a time, waiting in the Queue.
    case 'stream': {
      const [project, issue] = args;
      if (!project || !issue) throw new Error('usage: flask stream <project> <parent issue>');
      const r = (await api.startStream(project, issue)) as {
        started: boolean;
        id?: string;
        branch?: string;
        subIssues?: number;
        reason?: string;
      };
      if (!r.started) {
        console.log(r.reason);
        process.exitCode = 2;
      } else console.log(`stream ${r.id}: ${r.subIssues} sub-issues, into ${r.branch}\n  flask streams`);
      return;
    }
    case 'streams': {
      const items = (await api.streams()) as Array<{
        id: string;
        issueId: string;
        state: string;
        done: unknown[];
        current?: { issueId: string; jobId: string };
        note?: string;
        prUrl?: string;
      }>;
      if (!items.length) console.log('no streams');
      for (const f of items)
        console.log(
          `${f.id}  ${f.state.padEnd(8)} ${f.issueId}  ${f.done.length} done${f.current ? `, on ${f.current.issueId} (${f.current.jobId})` : ''}${f.note ? `\n    ${f.note}` : ''}${f.prUrl ? `\n    ${f.prUrl}` : ''}`,
        );
      return;
    }
    case 'queue': {
      const items = (await api.queue()) as Array<{
        id: string;
        project: string;
        title: string;
        startsAt: number;
        state: string;
        requestedBy?: string;
        note?: string;
      }>;
      if (!items.length) console.log('nothing is waiting in the Queue');
      for (const i of items)
        console.log(
          `${i.id}  ${i.state === 'failed' ? 'could not start' : new Date(i.startsAt).toLocaleString()}  ${i.project.padEnd(18)} ${i.title}${i.note ? `\n    ${i.note}` : ''}`,
        );
      return;
    }
    case 'unschedule': {
      const [id] = args;
      if (!id) throw new Error('usage: flask unschedule <id>');
      await api.cancelScheduled(id);
      console.log(`${id} taken back`);
      return;
    }
    case 'reschedule': {
      const { rest, flags } = options(args, ['in', 'at']);
      const [id] = rest;
      if (!id || (!flags.in && !flags.at) || (flags.in && flags.at))
        throw new Error('usage: flask reschedule <id> --in <15m> | --at <16:00>');
      const r = (await api.moveScheduled(id, flags.at ? { startAt: atToIso(flags.at) } : { startIn: flags.in })) as {
        startsAt: number;
      };
      console.log(`${id} now starts at ${new Date(r.startsAt).toLocaleString()}`);
      return;
    }
    case 'verify': {
      const { rest, flags } = options(args, ['base', 'issue']);
      const [project, branch, ...words] = rest;
      const prompt = words.join(' ').trim();
      if (!project || !branch || !prompt) throw new Error('usage: flask verify <project> <branch> "<what it does>"');
      const r = (await api.delegate({ project, prompt, branch, baseBranch: flags.base, issue: flags.issue })) as {
        jobId: string;
        pipeline: string;
      };
      console.log(`checking ${branch} of ${project} as job ${r.jobId} (${r.pipeline})\n  flask wait ${r.jobId}`);
      return;
    }
    case 'list': {
      const { items } = (await api.list()) as {
        items: Array<{
          jobId: string;
          phase: string | null;
          project: string | null;
          costUsd: number;
          title: string | null;
        }>;
      };
      for (const j of items)
        console.log(
          `${j.jobId}  ${(j.phase ?? '-').padEnd(12)} ${(j.project ?? '-').padEnd(20)} $${j.costUsd.toFixed(3)}  ${j.title ?? ''}`,
        );
      return;
    }
    case 'status':
      print(await api.status(job()));
      return;
    case 'result':
      print(await api.result(job()));
      return;
    case 'retry':
      print(await api.retry(job()));
      return;
    case 'wait': {
      const r = await waitForJob(api, job(), 24 * 3600_000, 5000, (phase) => console.error(`  ${phase}`));
      console.log(`${r.jobId}  ${r.workflowStatus.toLowerCase()}${r.phase ? ` (${r.phase})` : ''}`);
      // `taken-over` is a plan waiting, a branch that passed, or work that needs a person: only the task knows which.
      const handed =
        r.phase === 'taken-over'
          ? (((await api.task(job()).catch(() => null)) as { state?: string } | null)?.state ?? '')
          : '';
      const fine =
        ['ready', 'done', 'merged', 'unchanged', 'proposed', 'verified'].includes(r.phase ?? '') ||
        ['plan-proposed', 'verified'].includes(handed);
      if (!r.done || r.workflowStatus !== 'COMPLETED' || !fine) process.exitCode = 2;
      return;
    }
    case 'checkout': {
      const info = (await api.checkout(job())) as CheckoutInfo & {
        prUrl: string | null;
        state: string;
        setupFailure?: string | null;
        agentNotes: { summary: string | null; findings: Array<{ id: string; title: string }> };
      };
      if (!args.includes('--print')) checkoutHere(info, process.cwd());
      console.log(`${info.state}  ${info.branch}${info.prUrl ? `\n${info.prUrl}` : ''}`);
      if (args.includes('--print')) for (const c of info.commands) console.log(c);
      if (info.note) console.log(info.note);
      if (info.setupFailure)
        console.log(`\nThe repository's setup command failed during this job:\n${info.setupFailure.trimEnd()}`);
      if (info.agentNotes.summary) console.log(`\n${info.agentNotes.summary}`);
      for (const f of info.agentNotes.findings) console.log(`  ${f.id}: ${f.title}`);
      return;
    }
    case 'followup': {
      const rest = args.slice(1);
      const message = rest.join(' ').trim();
      if (!message) throw new Error('usage: flask followup <job> "<message>"');
      const r = (await api.followUp(job(), message)) as { jobId: string };
      console.log(`follow-up queued as job ${r.jobId}\n  flask status ${r.jobId}`);
      return;
    }
    case 'merge': {
      const { flags } = options(args.slice(1), ['how']);
      const r = (await api.merge(job(), flags.how)) as { jobId: string };
      console.log(
        `merging: job ${r.jobId} brings the branch up to date, resolves any conflicts, waits for the checks and merges\n  flask wait ${r.jobId}`,
      );
      return;
    }
    case 'stop':
      await api.stop(job());
      console.log(`stop sent to job ${job()}`);
      return;
    case 'cancel':
      await api.cancel(job());
      console.log(`cancel sent to job ${job()}`);
      return;
    case 'schedules': {
      const [action = 'list', id] = args;
      if (action === 'pause' && id) {
        await api.pauseSchedule(id);
        console.log(`paused ${id}`);
      } else if ((action === 'run' || action === 'resume') && id) {
        console.log(
          `${action === 'run' ? 'Running' : 'Resuming'} spends money, so it is done in the dashboard:\n  ${config.url.replace(/\/+$/, '')}/#schedules/${encodeURIComponent(id)}`,
        );
        process.exitCode = 1;
      } else if (action === 'list') {
        type Item = {
          id: string;
          name: string;
          state: string;
          note: string | null;
          schedule: string;
          timezone: string;
          nextRunAt: string | null;
          spentUsd: number;
          monthlyBudgetUsd: number;
          projects: string[];
        };
        let page = 1;
        let seen = 0;
        for (;;) {
          const found = (await api.schedules(page)) as { items: Item[]; total: number };
          for (const a of found.items) {
            const when =
              a.state === 'paused'
                ? `paused${a.note ? ` (${a.note})` : ''}`
                : a.nextRunAt
                  ? `next ${new Date(a.nextRunAt).toLocaleString()}`
                  : a.state;
            console.log(
              `${a.id.padEnd(28)} ${a.name}\n  ${a.schedule} ${a.timezone}, ${when}\n  $${a.spentUsd.toFixed(2)} of $${a.monthlyBudgetUsd} this month, on ${a.projects.join(', ')}`,
            );
          }
          seen += found.items.length;
          if (!found.items.length || seen >= found.total) break;
          page += 1;
        }
        if (!seen) console.log('no schedules');
      } else throw new Error('usage: flask schedules [pause <id>]');
      return;
    }
    case 'report':
      // What the progress hooks of earlier versions run; "flask setup" takes them out. It does nothing.
      return;
    case 'watch':
      await watchJob(new RestApi(config.url, config.token), job(), (line) => console.log(line));
      return;
    case 'say': {
      const text = args.slice(1).join(' ').trim();
      if (!text) throw new Error('usage: flask say <job> "<message>"');
      const sent = (await api.sendMessage(job(), text)) as { node: string; delivered: boolean };
      console.log(
        sent.delivered
          ? `the "${sent.node}" agent has your message`
          : `sent: it reaches the "${sent.node}" agent at its next step, if it takes one`,
      );
      return;
    }
    case 'artifacts': {
      const out = await api.artifacts(job(), args[1]);
      if (Array.isArray(out)) for (const f of out) console.log(f);
      else print(out);
      return;
    }
    case 'mcp': {
      const server = new McpServer({ name: 'flask', version: '0.1.0' });
      registerTools(server, api);
      await server.connect(new StdioServerTransport());
      return;
    }
    default:
      console.log(USAGE);
      process.exitCode = command && command !== 'help' ? 1 : 0;
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
