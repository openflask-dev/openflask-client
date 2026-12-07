# faber-client

Give work to your company's Faber from your terminal or your coding agent. The client needs only the
server's address and your own token.

## Set up with your agent

Give your coding agent (OpenCode, Claude Code, Codex or Cursor) this sentence, with your company's
address:

> Set up Faber from https://github.com/embleo/faber-client for https://faber.example.com

It follows [`AGENTS.md`](AGENTS.md). The one thing you do yourself is sign in, in the browser it
opens.

## Set up by hand

**You need:** Node 22 or newer, git, your company's Faber address, and an account that can sign in
to it. Linux or macOS.

```sh
# 1. get the client, into a folder you will keep
git clone https://github.com/embleo/faber-client.git
cd faber-client

# 2. download its libraries and build it
npm install

# 3. make `faber` a command on your computer
npm link

# 4. sign in: your browser opens, you sign in as you do to the Faber dashboard
faber login https://faber.example.com

# 5. download your company's pipelines, roles and checks, for running them on this machine
faber standards refresh

# 6. connect your coding agents, install the Faber skill and a subagent per role
faber setup                  # or only some: faber setup claude codex

# 7. check, and see what you can work on
faber doctor
faber projects
```

Replace `https://faber.example.com` with your company's address, and restart your agent afterwards.

If step 3 fails with a permissions error, your Node is installed system-wide. Keep your own commands
in your home folder instead, then run step 3 again:

```sh
npm config set prefix ~/.local     # and make sure ~/.local/bin is on your PATH
```

`faber setup` adds an MCP server named `faber` (the command `faber mcp`) to each agent, and keeps one
you already have. It links the skill into `~/.claude/skills` (Claude Code) or `~/.agents/skills`
(OpenCode, Codex, Cursor). Any other agent that runs local MCP servers works with `faber mcp`.

## Use

In your coding agent, ask in plain words: *"Delegate to Faber on web-app: add a health endpoint"*,
*"wait for that job, then check its branch out here"*.

In a terminal:

```sh
faber start web-app "Add a health endpoint"
faber wait <job>
cd ~/code/web-app && faber checkout <job>
faber followup <job> "also handle empty input"
```

Faber works on the repository as it is on its host (GitHub), not on your files: push what you want it
to see, and write each task so that it makes sense on its own.

## Finish what you started

Work as you always do, commit, and tell your agent *"complete it with Faber"*. You don't pick a mode:
Faber's tool looks at your clone.

| Your clone has | What happens |
|---|---|
| work committed beyond the base branch | it is pushed and Faber continues from it, on a branch of its own: yours is never written |
| nothing of yours | a new job from the base branch |
| uncommitted changes | refused: commit first |

It always says which it did. To start from the base branch despite your work, you must say so
(`--fresh`). The terminal does the same: `faber start <project> "what is left"` in your clone, or
`faber finish <project> "what is left"`, which refuses to start anything new.

## Run a pipeline on your machine

Any of your company's pipelines runs on your own machine too, with your own agent and model. The
pipelines, role instructions, skills and check rules come from Faber and are kept on your machine,
so a run works even when Faber cannot be reached.

```
You:    "Do this here, the company's way."
Agent:  faber run "Add a pricing page"           # a branch of its own, and the first step
        ... builds with you in the conversation; a review runs in a fresh subagent ...
        faber done done "Added the pricing page"  # commits, runs the checks, says what is next
```

- Steps that continue the conversation (build) run with you in the main conversation; steps that start
  fresh (a review) run in a subagent per role, which `faber setup` installs (Claude Code, OpenCode).
- The checks (protected paths, secrets, the repository's check command) run in your clone, and you see
  their output.
- `faber reporting on|off`: on, the run shows in Faber, marked local; what happens while Faber cannot be
  reached is sent later. Off, nothing is sent.
- `faber finish <project> "<what is left>"` in a run hands it to Faber, which carries it on at its step.
  `faber pull <job>` stops a job on Faber and carries it on here.
- `faber standards refresh` takes the latest pipelines; `faber run --stop` ends a run, keeping its branch.

While Faber works, `faber watch <job>` follows it in your terminal and `faber say <job> "<message>"`
sends its agent a message.

## Commands

| Command | What it does |
|---|---|
| `faber login [url]` / `logout` / `whoami` | Sign in through the browser, sign out, show who you are |
| `faber setup [agent...]` | Connect your coding agents and install the skill |
| `faber doctor [--json]` | What is set up and what is missing |
| `faber projects` | The repositories you can work on |
| `faber start <project> "<task>"` / `finish <project> "<what is left>"` | Give work to Faber from your clone: finishes yours, or starts new |
| `faber run [--local] "<task>"` / `next` / `done <outcome> "<summary>"` / `run --stop` | Run a pipeline on your machine |
| `faber pull <job>` | Carry a job on Faber on here |
| `faber standards [refresh]` / `reporting [on\|off]` | The pipelines kept here; whether local runs are reported |
| `faber watch <job>` / `say <job> "<message>"` | Follow Faber's agent, tell it something |
| `faber verify <project> <branch> "<what it does>"` | Have a branch you pushed checked |
| `faber list` / `status <job>` / `result <job>` | Follow jobs |
| `faber wait <job>` | Wait until it ends |
| `faber artifacts <job> [path]` | Its diffs, reports and transcripts |
| `faber checkout <job> [--print]` | Get its branch into the clone you are in |
| `faber followup <job> "<message>"` | More work on the same branch and pull request |
| `faber stop <job>` / `retry <job>` / `cancel <job>` | End and keep the work, run again, cancel |
| `faber schedules` / `schedules pause <id>` | Work on a timetable: list it, or stop one (run and resume in the dashboard) |
| `faber merge <job>` | Merge the job's pull request: asking is the decision, conflicts are resolved by an agent |
| `faber mcp` | The MCP server your agent runs |

What you may do follows your role on each repository, and your company can switch some actions off.

### Signing in

A sign-in lapses after 3 days without use, and after 30 days at most; run `faber login` again, and a
running agent picks it up. `faber logout` ends it on the server too.

The browser must be on the same computer as the command. Where it is not (SSH, CI), create a token in
the dashboard (account button -> Configure account) and use `faber login <url> --token`, or set
`FABER_URL` and `FABER_TOKEN`, which override what `login` saved in `~/.config/faber/config.json`.

## Update, remove

```sh
git pull && npm install                      # update, in the faber-client folder
faber logout && npm unlink -g faber-client   # remove
```

To remove it from your agents too: delete the `faber` MCP server from each (`claude mcp remove faber
--scope user`, `codex mcp remove faber`, or its settings file) and the `faber` link in
`~/.claude/skills` and `~/.agents/skills`. Then delete the folder, and revoke any token you made in the
dashboard.

## Develop

`npm test`. The server also offers these tools itself at `<server>/v1/mcp`: keep the two the same.

## License

[MIT](LICENSE)
