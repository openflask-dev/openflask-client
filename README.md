<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="OpenFlask" width="300">
  </picture>
</h1>

<p align="center"><strong>Your team's OpenFlask, from your terminal and your coding agent.</strong></p>

<p align="center">
  <a href="https://docs.openflask.dev/client/install">Install</a> |
  <a href="https://docs.openflask.dev/cli/overview">Commands</a> |
  <a href="https://docs.openflask.dev/client/prompting">Prompting</a> |
  <a href="https://docs.openflask.dev">Docs</a> |
  <a href="https://github.com/openflask-dev/openflask">OpenFlask</a>
</p>

[OpenFlask](https://github.com/openflask-dev/openflask) runs coding agents on your team's repositories and returns pull requests. This is
its client: the `flask` command, and an MCP server for Claude Code, Codex, OpenCode and Cursor.

|  |  |
| - | - |
| [**Delegate a task**](https://docs.openflask.dev/client/delegate) | Hand it to OpenFlask, go on with your day, and review the pull request when it is ready. |
| [**Run a pipeline here**](https://docs.openflask.dev/client/local-jobs) | The same steps, checks and review as your team's, on your machine, with your own agent and model. |
| [**Use it for every change**](https://docs.openflask.dev/client/automatic-pipelines) | Turn it on in a project once, and ask your agent for changes as you always do. |
| [**Move work both ways**](https://docs.openflask.dev/client/pull) | Let OpenFlask finish what you started, or take one of its jobs over. |

## Quickstart

**You need:** Node.js 22 or later, git, Linux or macOS, and the address of an OpenFlask that is running: your company's, or
[one on your own machine](https://docs.openflask.dev/quickstart).

### Let your agent do it

Give your coding agent this sentence, with your address:

> Set up OpenFlask from https://github.com/openflask-dev/openflask-client for https://openflask.example.com

You only sign in, in the browser that it opens.

### Or do it yourself

```bash
# Get the client, into a folder you will keep, and make `flask` a command
git clone https://github.com/openflask-dev/openflask-client.git
cd openflask-client
npm install
npm link

# Sign in, get your team's pipelines and connect your coding agents
flask setup https://openflask.example.com
```

Your browser opens for you to sign in, and at the end you see the repositories you can work on. Then restart your coding agent.
You do this once. When your team changes its pipelines, get the new ones with `flask standards refresh`.

If something does not work, run `flask doctor`, or see the [install guide](https://docs.openflask.dev/client/install). It covers
permission errors, signing in without a browser, updating and removing.

## Use it

### Give work to OpenFlask

Ask your coding agent in plain words:

> Delegate to OpenFlask on web-app: add a health endpoint. Wait for it, then check its branch out here.

Or use the terminal:

```bash
flask start web-app "Add a health endpoint"
flask wait <job>
flask checkout <job>
flask followup <job> "also handle empty input"
```

OpenFlask works on the repository as it is on GitHub, not on your files, so push what you want it to see.

### Run a pipeline on your machine

```bash
flask run "Add a pricing page"
```

### Use it for every change in a project

```bash
cd ~/code/web-app
flask init
```

From your next session there, your agent takes each change through a pipeline, and you see every phase:

```text
◆ OpenFlask | Pipeline: Standard | Phase 1/3: Build | FINISHED: done (1m 8s)
◆ OpenFlask | Pipeline: Standard | Phase 2/3: Check code | PASSED (1s)
◆ OpenFlask | Pipeline: Standard | Phase 3/3: Review | FINISHED: approve (24s)
◆ OpenFlask | Pipeline: Standard | DONE: ready
  Pull request: https://github.com/acme/web-app/pull/42
```

For work that does not fit a pipeline, `flask off` pauses it in that clone and `flask on` turns it on again. Start a new session
after either. `flask init` commits nothing to your repository.

## How it works

- **On OpenFlask**, a job runs in a sandbox on the server. The client starts it, follows it and fetches its branch.
- **On your machine**, the client keeps a copy of your team's pipelines, agents, skills and checks. Your own coding agent does
  the work, and each step starts with a fresh context where your agent has subagents.
- **You stay in charge.** The client acts as you, with your role on each repository. Where a pipeline names a person, your agent
  proposes first and waits for your answer.

## Learn more

- [Every command](https://docs.openflask.dev/cli/overview), or `flask --help`
- [How to write a good task](https://docs.openflask.dev/client/prompting)
- [Two jobs at once](https://docs.openflask.dev/client/parallel-jobs)
- [Which model each phase uses](https://docs.openflask.dev/config/models)

## Contributing

Issues and pull requests are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), and report a vulnerability as
[`SECURITY.md`](SECURITY.md) says.

## Licence

[MIT](LICENSE)
