# contextdiff

[![npm version](https://img.shields.io/npm/v/@farryq/contextdiff.svg)](https://www.npmjs.com/package/@farryq/contextdiff)
[![CI](https://github.com/farryq/contextdiff/actions/workflows/ci.yml/badge.svg)](https://github.com/farryq/contextdiff/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency **AI Agent context bundle diff CLI** — compare `CLAUDE.md`/`AGENTS.md`/`.cursorrules`, system prompts, `mcp.json`, and tool JSON Schemas between two directories to measure exact **token delta**, **prefix-cache reuse %**, **added/removed MCP servers**, and **USD impact per 10,000 turns** before merging PRs.

## Quick Start

```bash
# Diff git refs directly & emit a GitHub PR Markdown comment table
npx @farryq/contextdiff main..HEAD --model claude-sonnet-4 --markdown --max-delta-tokens 500 --ci

# Diff two repo snapshots and fail CI if AI context grew by more than 500 tokens
npx @farryq/contextdiff ./before ./after --model claude-sonnet-4 --max-delta-tokens 500 --ci

# JSON output for PR comment bots
npx @farryq/contextdiff ./before ./after --json

# Run built-in demo
npx @farryq/contextdiff --demo
```

## Programmatic API

```ts
import { loadContextBundle, diffContextBundles, renderDiffTerminal } from "@farryq/contextdiff";

const report = diffContextBundles(loadContextBundle("./before"), loadContextBundle("./after"), {
  model: "claude-sonnet-4",
});
console.log(renderDiffTerminal(report));
```

## GitHub Actions

```yaml
- uses: farryq/contextdiff@v0.4.0
  with:
    range: origin/main..HEAD
    model: claude-sonnet-4
    max-delta-tokens: "500"
    markdown-summary: "true"
```

## License

MIT © farryq
