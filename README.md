# openflask-client

Give work to your company's OpenFlask from your terminal or your coding agent. The client needs only the server's address and
your own token.

## Set up with your agent

Give your coding agent (OpenCode, Claude Code, Codex or Cursor) this sentence, with your company's address:

> Set up OpenFlask from https://github.com/embleo/openflask-client for https://openflask.example.com

It follows [`AGENTS.md`](AGENTS.md). The one thing you do yourself is sign in, in the browser it opens.

## Set up by hand

You need Node 22 or later, git, your company's OpenFlask address and an account that can sign in to it (Linux or macOS).

```sh
git clone https://github.com/embleo/openflask-client.git && cd openflask-client
npm install && npm link
flask login https://openflask.example.com   # your browser opens
flask setup                                 # connects your coding agents and installs the skill
flask doctor                                # what is set up and what is missing
```

Restart your agent afterwards. If `npm link` fails with a permissions error, see the
[install guide](https://docs.openflask.dev/client/install).

## Use

In your coding agent, ask in plain words: *"Delegate to OpenFlask on web-app: add a health endpoint"*. Or in a terminal:

```sh
flask start web-app "Add a health endpoint"
flask wait <job>
flask checkout <job>
```

OpenFlask works on the repository as it is on GitHub, not on your files: push what you want it to see, and write each task so
that it makes sense on its own.

## Read more

[Every command, finishing work you started, running pipelines on your machine, updating and removing](https://docs.openflask.dev/cli/overview)
are in the docs. Report problems and ideas as issues; changes follow [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Develop

`npm run check` and `npm test`. The server offers the same tools at `<server>/v1/mcp`; keep the two in step (see
[`AGENTS.md`](AGENTS.md)).

## Licence

[MIT](LICENSE)
