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
3. Tell them their browser is about to open for them to sign in, then run `flask login <address>`.
   It waits up to 5 minutes, so give the command that long or run it in the background, and show them
   the address it prints in case no browser opens. If they are on another computer than this one
   (for example over SSH), the browser cannot answer: ask them to run
   `flask login <address> --token` **in their own terminal**, with a token from the dashboard.
4. Run `flask setup`. It connects the coding agents it finds and installs the `flask` skill. If they
   only want some, name them: `flask setup claude codex` (`opencode`, `claude`, `codex`, `cursor`).
5. Run `flask doctor --json`. For each check that is not `ok`, do or explain its `fix`, then run it
   again. Do not report success while one is failing.
6. Run `flask projects`, and tell them what they can work on, that they must restart their agent to
   see the new tools, and one thing to try: "Delegate to OpenFlask on <project>: <a small task>".

Do not start a job as part of setting up.

## Working on this repository

`npm test` builds and runs the tests. The server offers the same MCP tools at `<server>/v1/mcp`:
keep `src/tools.ts` and `src/api.ts` the same there.
