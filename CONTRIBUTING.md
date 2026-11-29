# Contributing

Issues and pull requests are welcome.

## Before you open a pull request

Run both checks from the repo root:

```bash
node --test tests/
claude plugin validate .
cd src/dashboard && npm ci && npm test && npm run typecheck && npm run lint && npm run format:check
```

## Guidelines

- Pipeline changes (`.claude/workflows/`, `.claude/agents/`, `.claude/skills/`) need a test in `tests/pipeline-flow.test.mjs`. The tests stub the agents, so they cost no tokens.
- Read [PATTERNS.md](PATTERNS.md) before you add, remove or reorder a stage.
- A new agent goes in `.claude/agents/` and in the `agents` list of `.claude-plugin/plugin.json`. The tests fail if the two drift.
- The dashboard stays read-only. It must not write to a run directory.
- Do not add dashboard dependencies without opening an issue first. See [PRODUCT.md](PRODUCT.md).
- Never commit run artifacts, tokens or personal paths.
