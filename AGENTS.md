# openflask-client

The `flask` command and MCP server developers use to give work to their company's OpenFlask.

## Setting it up for someone

Do this when a person asks you to set up or install OpenFlask. You need their company's OpenFlask address
(`https://…`): ask for it if they did not give it.

**Never read or print `~/.config/openflask/config.json`, and never ask them for a token.** Signing in
happens in their browser; no token needs to pass through you.

1. Clone the repository, if you are not already in it, into a folder they will keep: the command
   runs from the clone. Ask where, and suggest their usual projects folder.
2. In the clone: `npm install`, then `npm link`.
   If `npm link` fails with `EACCES`, Node is installed system-wide. Ask before changing their npm
   settings, then run `npm config set prefix ~/.local` and `npm link` again. `~/.local/bin` must be
   on their PATH; if it is not, tell them the line to add to their shell profile.
3. Tell them their browser is about to open for them to sign in, then run `flask setup <address>`. It signs them in, gets the
   company's pipelines, connects the coding agents it finds and installs the `flask` skill. If they only want some agents,
   name them: `flask setup <address> claude codex` (`opencode`, `claude`, `codex`, `cursor`).
   It waits up to 5 minutes for the sign-in, so give the command that long or run it in the background, and show them
   the address it prints in case no browser opens. If they are on another computer than this one
   (for example over SSH), the browser cannot answer: ask them to run
   `flask setup <address> --token` **in their own terminal**, with a token from the dashboard.
4. Run `flask doctor --json`. For each check that is not `ok`, do or explain its `fix`, then run it
   again. Do not report success while one is failing, except for agents they did not want connected.
5. Tell them which repositories they can work on (`flask projects`), that they must restart their agent to
   see the new tools, and one thing to try: "Delegate to OpenFlask on <project>: <a small task>".

Do not start a job as part of setting up.

## Working on this repository

This file is the only place with rules; `CLAUDE.md`, `.github/copilot-instructions.md`, `.cursor/rules/` and `.gemini/` only
point here, and `npm run check` fails if one stops doing that.

- `npm run check`: type check, lint, formatting, agent files. `npm test`: builds and runs the tests. Both must pass before
  you say a change is done; say what they printed. Prettier decides formatting (`npm run format`); do not hand-format.
- Git hooks run on commit (staged files) and on push (the check and the tests). Do not skip them; fix the cause.
- The server offers the same MCP tools at `<server>/v1/mcp`: keep `src/tools.ts` and `src/api.ts` the same there.
- Names: the command is `flask`, the product is OpenFlask, a request is a task (`tas-`), one execution is a job (`job-`).
  The environment variables are `OPENFLASK_URL` and `OPENFLASK_TOKEN`.
- A change in behaviour comes with a test. Comments say why, not what.
- Never edit environment files, never print a token, never commit secrets.
- Small commits, one idea each; end an AI-written commit with your `Co-Authored-By` trailer. Do not push unless asked.
- Plans and notes go in `playground/` (git-ignored), never in a commit. No personal or deployment details in tracked files.
- The end-user skill in `skills/flask` is for people using OpenFlask, not for changing this code.

## README

The README is the front door and a short guide, in a clear shape: what it is and a picture, the main features, how to try
it with exact commands, how it works at a glance, where to read more, how to contribute. It can be long where each part is
concrete, and short where the documentation owns the detail. Do not paste the manual into it (every option, every command), and
leave out status history, ports and passwords, and file-by-file tours. A README never holds the only copy of a fact. Names as in
this file.
