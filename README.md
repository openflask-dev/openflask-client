# faber-client

Give work to your company's Faber from your terminal or your coding agent. The client needs only the
server's address and your own token.

## Set up

**You need:** Node 22 or newer, git, your company's Faber address, and an account that can sign in
to it. Linux or macOS.

```sh
# 1. get the client
git clone https://github.com/embleo/faber-client.git
cd faber-client

# 2. download its libraries and build it
npm install

# 3. make `faber` a command on your computer
npm link

# 4. connect (create the token in the Faber dashboard: account button -> Configure account)
faber login https://faber.example.com

# 5. check who you are and what you can work on
faber whoami
faber projects
```

Replace `https://faber.example.com` with your company's address.

**6. Add it to your coding agent:**

```sh
# OpenCode
opencode mcp add faber --global -- faber mcp
opencode mcp list

# Claude Code
claude mcp add --scope user faber -- faber mcp
claude mcp list
```

Any other agent that can run a local MCP server works with the command `faber mcp`.

If step 3 fails with a permissions error, your Node is installed system-wide. Keep your own commands
in your home folder instead, then run step 3 again:

```sh
npm config set prefix ~/.local     # and make sure ~/.local/bin is on your PATH
```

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

## Commands

| Command | What it does |
|---|---|
| `faber login [url]` / `logout` / `whoami` | Connect, disconnect, show who you are |
| `faber projects` | The repositories you can work on |
| `faber start <project> "<task>"` | Start a job (`--pipeline`, `--base`, `--issue`) |
| `faber verify <project> <branch> "<what it does>"` | Have a branch you pushed checked |
| `faber list` / `status <job>` / `result <job>` | Follow jobs |
| `faber wait <job>` | Wait until it ends |
| `faber artifacts <job> [path]` | Its diffs, reports and transcripts |
| `faber checkout <job> [--print]` | Get its branch into the clone you are in |
| `faber followup <job> "<message>"` | More work on the same branch and pull request |
| `faber stop <job>` / `retry <job>` / `cancel <job>` | End and keep the work, run again, cancel |
| `faber merge <job>` | Check the pull request and get the link where you confirm the merge |
| `faber mcp` | The MCP server your agent runs |

What you may do follows your role on each repository, and your company can switch some actions off.

`FABER_URL` and `FABER_TOKEN` override what `login` saved, in `~/.config/faber/config.json`.

## Update, remove

```sh
git pull && npm install                  # update, in the faber-client folder
faber logout && npm unlink -g faber-client   # remove, then delete the folder
```

Revoke your token in the dashboard if you no longer need it.

## Develop

`npm test`. The server also offers these tools itself at `<server>/v1/mcp`: keep the two the same.
