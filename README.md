<h1 align="center">openflask-client</h1>

<p align="center"><strong>Give work to your company's OpenFlask from your terminal or your coding agent.</strong></p>

<p align="center">
  <a href="https://docs.openflask.dev/client/install">Install guide</a> |
  <a href="https://docs.openflask.dev/cli/overview">Commands</a> |
  <a href="https://docs.openflask.dev/client/prompting">Prompting</a> |
  <a href="https://docs.openflask.dev">Docs</a> |
  <a href="https://github.com/embleo/openflask">OpenFlask</a>
</p>

[OpenFlask](https://github.com/embleo/openflask) runs coding agents on your team's repositories and returns pull requests. This
client is how a developer uses it without leaving their own tools:

- **Delegate** a task from Claude Code, Codex, OpenCode or Cursor, or from a terminal, and wait for the result.
- **Check out** the job's branch, run it locally, and send it back with a follow-up.
- **Finish** work you started: commit, and have OpenFlask carry on from your branch.
- **Run a company pipeline** on your own machine, with your own agent and model.

It needs only the server's address and your own token.

## Set up with your agent

Give your coding agent (OpenCode, Claude Code, Codex or Cursor) this sentence, with your company's
address:

> Set up OpenFlask from https://github.com/embleo/openflask-client for https://openflask.example.com

It follows [`AGENTS.md`](AGENTS.md). The one thing you do yourself is sign in, in the browser it
opens.

## Set up by hand

**You need:** Node 22 or newer, git, your company's OpenFlask address, and an account that can sign in
to it. Linux or macOS.

```sh
# 1. get the client, into a folder you will keep
git clone https://github.com/embleo/openflask-client.git
cd openflask-client

# 2. download its libraries and build it
npm install

# 3. make `flask` a command on your computer
npm link

# 4. sign in: your browser opens, you sign in as you do to the OpenFlask dashboard
flask login https://openflask.example.com

# 5. download your company's pipelines, agents and checks, for running them on this machine
flask standards refresh

# 6. connect your coding agents, install the OpenFlask skill and a subagent per agent
flask setup                  # or only some: flask setup claude codex

# 7. check, and see what you can work on
flask doctor
flask projects
```

Replace `https://openflask.example.com` with your company's address, and restart your agent afterwards.

If step 3 fails with a permissions error, your Node is installed system-wide. Keep your own commands
in your home folder instead, then run step 3 again:

```sh
npm config set prefix ~/.local     # and make sure ~/.local/bin is on your PATH
```

`flask setup` adds an MCP server named `flask` (the command `flask mcp`) to each agent, and keeps one
you already have. It links the skill into `~/.claude/skills` (Claude Code) or `~/.agents/skills`
(OpenCode, Codex, Cursor). Any other agent that runs local MCP servers works with `flask mcp`.

## Use

In your coding agent, ask in plain words: *"Delegate to OpenFlask on web-app: add a health endpoint"*,
*"wait for that job, then check its branch out here"*.

In a terminal:

```sh
flask start web-app "Add a health endpoint"
flask wait <job>
cd ~/code/web-app && flask checkout <job>
flask followup <job> "also handle empty input"
```

OpenFlask works on the repository as it is on its host (GitHub), not on your files: push what you want it
to see, and write each task so that it makes sense on its own.

## On in a project, without asking

Set up a project once, and ask Claude Code for changes as you always do:

```sh
cd ~/code/web-app
flask init
```

From your next session there, every change is an OpenFlask run on your machine, always in the same shape:

```text
◆ OpenFlask | Pipeline: Standard | Phase 1/3: Build | STARTED
◆ OpenFlask | Pipeline: Standard | Phase 1/3: Build | FINISHED: done (1m 8s)
  what was done, and the files changed
◆ OpenFlask | Pipeline: Standard | Phase 2/3: Check code | PASSED (1s)
◆ OpenFlask | Pipeline: Standard | Phase 3/3: Review | STARTED
...
◆ OpenFlask | Pipeline: Standard | DONE: ready
  Pull request: https://github.com/acme/web-app/pull/42
```

- **The pipeline fits the request**: a bug report is reproduced before it is fixed, and a plan builds nothing.
- **Each phase is a subagent** with a fresh context, given its instructions and what the earlier phases made.
- **You take part where the pipeline says a person may** (`by: [flask, person]`, the build in the shipped ones). The agent
  proposes an approach and changes nothing until you agree; after building it asks whether you are happy, and it goes on
  only when you say so. The other phases run by themselves and judge the result, yours and the agent's alike.
- **You see each phase** as it starts and ends, and a status line under the prompt says which one is at work. `flask init`
  sets it only where you have no status line of your own. It also makes Claude wait for each phase; Claude Code can only do
  that for every subagent in the project, until you `flask off` (Ctrl+B still sends one to the background).
- **It ends as on the server**: a run that is fit to merge is pushed and its pull request opened. More on the same task
  goes to the same branch and pull request, or to a new branch once that one is merged. For several pieces of work with one
  pull request at the end, use a work stream (a parent issue with sub-issues).

A question is just answered. A change takes longer and uses more of your model than without OpenFlask. Claude Code asks you
before it runs a command you have not allowed, in a phase too.

**In Codex** (new, less proven): `flask init` also adds hooks to `~/.codex/hooks.json`. Codex runs them only once you
trust them, with `/hooks`, and again after they change. They start OpenFlask for your changes, block edits during a
proposal and to protected files, and tell your reply from the agent's. There is no status line, and until the hooks are
trusted nothing enforces any of this.

**In OpenCode** (new, less proven): `flask init` also adds a plugin, `~/.config/opencode/plugins/openflask.js`. It gives
the session the rules, blocks edits the same way, and tells your reply from the agent's. It cannot show you anything
itself, so the agent passes the overviews on, and there is no status line.

**What `flask init` writes, none of it committed:**

- **For you, once:** the hooks and the right to run `flask`, in `~/.claude/settings.json`. They do nothing in a project
  that is not set up.
- **For the project:** its repository in your list (`flask init --list`), so your other clones of it are covered, and what
  must not reach other projects (waiting for phases, the status line, the run's own files) in
  `.claude/settings.local.json`, which git ignores. A new clone gets this in its first session, so start a second one
  there. Where that file is committed, `flask init` leaves it alone and stops.

`flask off` pauses a clone and `flask on` turns it on again. `flask init --remove` takes the project out, and
`flask uninstall` takes the hooks out of Claude Code.

### More than one job at a time

A folder holds one run. For a second job, start another session in a Git worktree of its own, which has its own files,
branch and run:

```sh
flask worktree fix-login                  # with your agent's own worktrees; --agent says which
```

It opens a session in a new worktree made by your agent's own `--worktree`, so the folder is where that agent puts it.
`--task "<what to do>"` starts it on a task.

| Agent       | Name                  |                                                                              |
| ----------- | --------------------- | ---------------------------------------------------------------------------- |
| Claude Code | yours, or it picks one |                                                                              |
| Codex       | always its own        |                                                                              |
| OpenCode    | yours, or it picks one | the worktree is made with one short `opencode run`, which uses your model once |

A worktree is a fresh checkout: install the project's dependencies there first.

### Which model each phase runs on

Your company's pipelines say what each step prefers: a model, how strong a one (`quality`) and how much thought (`reasoning`).
In Claude Code a phase runs on the preferred model if it is one of Anthropic's, else on the one your OpenFlask names for that
quality, and with neither on your own. This is for the phases only: the conversation itself stays on your model.

A cap keeps any phase from going higher than you want. There is none until you set one:

```sh
flask cap quality high        # nothing stronger than "high"
flask cap reasoning medium
flask cap                     # what is set
flask cap reset               # or: flask cap reset quality
```

## Finish what you started

Work as you always do, commit, and tell your agent *"complete it with OpenFlask"*. You don't pick a mode:
OpenFlask's tool looks at your clone.

| Your clone has | What happens |
|---|---|
| work committed beyond the base branch | it is pushed and OpenFlask continues from it, on a branch of its own: yours is never written |
| nothing of yours | a new job from the base branch |
| uncommitted changes | refused: commit first |

It always says which it did. To start from the base branch despite your work, you must say so
(`--fresh`). The terminal does the same: `flask start <project> "what is left"` in your clone, or
`flask finish <project> "what is left"`, which refuses to start anything new.

## Run a pipeline on your machine

Any of your company's pipelines runs on your own machine too, with your own agent and model. The
pipelines, agent instructions, skills and check rules come from OpenFlask and are kept on your machine,
so a run works even when OpenFlask cannot be reached.

```
You:    "Do this here, the company's way."
Agent:  flask run "Add a pricing page"           # a branch of its own, and the first step
        ... a subagent builds it ...
        flask done done --commit "Add a pricing page"  # commits, runs the checks, says what is next
```

- Each step runs in a subagent per agent, which `flask setup` installs (Claude Code, OpenCode), and you are told as each
  one starts and ends.
- The checks (protected paths, secrets, the repository's check command) run in your clone, and you see
  their output.
- `flask reporting on|off`: on, the run shows in OpenFlask, marked local; what happens while OpenFlask cannot be
  reached is sent later. Off, nothing is sent.
- `flask finish <project> "<what is left>"` in a run hands it to OpenFlask, which carries it on at its step.
  `flask pull <job>` stops a job on OpenFlask and carries it on here.
- `flask standards refresh` takes the latest pipelines; `flask run --stop` ends a run, keeping its branch.

While OpenFlask works, `flask watch <job>` follows it in your terminal and `flask say <job> "<message>"`
sends its agent a message.

## Commands

| Command | What it does |
|---|---|
| `flask login [url]` / `logout` / `whoami` | Sign in through the browser, sign out, show who you are |
| `flask setup [agent...]` | Connect your coding agents and install the skill |
| `flask init` / `off` / `on` | Every change you ask Claude Code for in this project is run in phases; pause it |
| `flask uninstall` | Take OpenFlask's hooks out of Claude Code |
| `flask cap [quality\|reasoning <level>]` / `cap reset` | The highest model quality and reasoning a phase may use here |
| `flask doctor [--json]` | What is set up and what is missing |
| `flask projects` | The repositories you can work on |
| `flask start <project> "<task>"` / `finish <project> "<what is left>"` | Give work to OpenFlask from your clone: finishes yours, or starts new |
| `flask run [--local] "<task>"` / `next` / `done <outcome>` / `run --stop` | Run a pipeline on your machine |
| `flask pull <job>` | Carry a job on OpenFlask on here |
| `flask standards [refresh]` / `reporting [on\|off]` | The pipelines kept here; whether local runs are reported |
| `flask watch <job>` / `say <job> "<message>"` | Follow OpenFlask's agent, tell it something |
| `flask verify <project> <branch> "<what it does>"` | Have a branch you pushed checked |
| `flask list` / `status <job>` / `result <job>` | Follow jobs |
| `flask wait <job>` | Wait until it ends |
| `flask artifacts <job> [path]` | Its diffs, reports and transcripts |
| `flask checkout <job> [--print]` | Get its branch into the clone you are in |
| `flask followup <job> "<message>"` | More work on the same branch and pull request |
| `flask stop <job>` / `retry <job>` / `cancel <job>` | End and keep the work, run again, cancel |
| `flask schedules` / `schedules pause <id>` | Work on a timetable: list it, or stop one (run and resume in the dashboard) |
| `flask merge <job>` | Merge the job's pull request: asking is the decision, conflicts are resolved by an agent |
| `flask mcp` | The MCP server your agent runs |

What you may do follows your role on each repository, and your company can switch some actions off.

### Signing in

A sign-in lapses after 3 days without use, and after 30 days at most; run `flask login` again, and a
running agent picks it up. `flask logout` ends it on the server too.

The browser must be on the same computer as the command. Where it is not (SSH, CI), create a token in
the dashboard (account button -> Configure account) and use `flask login <url> --token`, or set
`OPENFLASK_URL` and `OPENFLASK_TOKEN`, which override what `login` saved in `~/.config/openflask/config.json`.

## Update, remove

```sh
git pull && npm install                      # update, in the openflask-client folder
flask uninstall && flask logout && npm unlink -g openflask-client   # remove
```

To remove it from your agents too: delete the `flask` MCP server from each (`claude mcp remove flask
--scope user`, `codex mcp remove flask`, or its settings file) and the `flask` link in
`~/.claude/skills` and `~/.agents/skills`. Then delete the folder, and revoke any token you made in the
dashboard.

## Develop

`npm run check` and `npm test`. The server also offers these tools itself at `<server>/v1/mcp`: keep the two the same. Changes follow
[`CONTRIBUTING.md`](CONTRIBUTING.md); the rules for people and agents are in [`AGENTS.md`](AGENTS.md).

## Licence

[MIT](LICENSE)
