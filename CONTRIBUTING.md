# Contributing to openflask-client

The rules are in [`AGENTS.md`](AGENTS.md). In short:

```
nvm use && npm ci
npm run check
npm test
```

One idea per pull request, with a test for any change in behaviour. Prettier decides formatting. Hooks run on commit and on push;
please do not skip them. If an AI agent helped, say so in the pull request. Report vulnerabilities as in [`SECURITY.md`](SECURITY.md).
