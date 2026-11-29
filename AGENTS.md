# faber-client

The `faber` command and MCP server developers use to give work to their company's Faber.

## Setting it up for someone

Do this when a person asks you to set up or install Faber. You need their company's Faber address
(`https://…`): ask for it if they did not give it.

**Never ask for their token, and never read or print `~/.config/faber/config.json`.** Signing in is
the one step they do themselves.

1. Clone the repository, if you are not already in it, into a folder they will keep: the command
   runs from the clone. Ask where, and suggest their usual projects folder.
2. In the clone: `npm install`, then `npm link`.
   If `npm link` fails with `EACCES`, Node is installed system-wide. Ask before changing their npm
   settings, then run `npm config set prefix ~/.local` and `npm link` again. `~/.local/bin` must be
   on their PATH; if it is not, tell them the line to add to their shell profile.
3. Ask them to sign in **in their own terminal** (not through you):
   create a token in the Faber dashboard (account button, then Configure account), then run
   `faber login <address>` and paste it. Wait until they say it is done.
4. Run `faber setup`. It connects the coding agents it finds and installs the `faber` skill. If they
   only want some, name them: `faber setup claude codex` (`opencode`, `claude`, `codex`, `cursor`).
5. Run `faber doctor --json`. For each check that is not `ok`, do or explain its `fix`, then run it
   again. Do not report success while one is failing.
6. Run `faber projects`, and tell them what they can work on, that they must restart their agent to
   see the new tools, and one thing to try: "Delegate to Faber on <project>: <a small task>".

Do not start a job as part of setting up.

## Working on this repository

`npm test` builds and runs the tests. The server offers the same MCP tools at `<server>/v1/mcp`:
keep `src/tools.ts` and `src/api.ts` the same there.
