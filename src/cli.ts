import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  diffContextBundles,
  evaluateGates,
  loadContextBundle,
  renderDiffMarkdown,
  renderDiffTerminal,
  type GateOptions,
} from "./diff.js";
import { loadContextBundleFromGitRef } from "./git.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function runDemo(isJson: boolean, model: string | undefined, isMarkdown: boolean, isCi: boolean, gates: GateOptions): void {
  const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), "contextdiff-a-"));
  const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), "contextdiff-b-"));
  try {
    fs.writeFileSync(path.join(tmpA, "CLAUDE.md"), "# Repo Rules\nKeep edits minimal and run vitest before pushing.\n", "utf8");
    fs.writeFileSync(
      path.join(tmpA, "mcp.json"),
      JSON.stringify({ mcpServers: { filesystem: { command: "npx", args: ["@modelcontextprotocol/server-filesystem@1.0.0", "."] } } }, null, 2),
      "utf8"
    );
    fs.mkdirSync(path.join(tmpA, "prompts"), { recursive: true });
    fs.writeFileSync(path.join(tmpA, "prompts", "system.md"), "You are a concise coding assistant.\nAlways cite exact file paths.\n", "utf8");

    // v2 adds verbose rules, shifts top of system prompt (breaks cache prefix), and adds a new MCP server
    fs.writeFileSync(
      path.join(tmpB, "CLAUDE.md"),
      "# Repo Rules\nKeep edits minimal and run vitest before pushing.\n" + "Always explain every trade-off in three bullet points with examples. ".repeat(12) + "\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpB, "mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            filesystem: { command: "npx", args: ["@modelcontextprotocol/server-filesystem@1.0.0", "."] },
            github: { command: "npx", args: ["@modelcontextprotocol/server-github@1.0.0"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );
    fs.mkdirSync(path.join(tmpB, "prompts"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpB, "prompts", "system.md"),
      "Timestamp: 2026-12-19T21:55:00Z\nYou are a concise coding assistant.\nAlways cite exact file paths.\n",
      "utf8"
    );

    const report = diffContextBundles(loadContextBundle(tmpA), loadContextBundle(tmpB), { model });
    console.log(
      isJson
        ? JSON.stringify(report, null, 2)
        : isMarkdown
          ? renderDiffMarkdown(report)
          : renderDiffTerminal(report)
    );
    if (isCi) {
      const gate = evaluateGates(report, gates);
      if (!gate.passed) {
        if (!isJson) console.error(`\nCI Gate FAILED:\n${gate.failures.map((f) => `  - ${f}`).join("\n")}`);
        process.exitCode = 1;
      }
    }
  } finally {
    fs.rmSync(tmpA, { recursive: true, force: true });
    fs.rmSync(tmpB, { recursive: true, force: true });
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(`contextdiff v0.3.0 — Compare AI Agent context bundles (rules, prompts, MCP, schemas) for token & cost deltas

Usage:
  contextdiff <beforeDir> <afterDir> [--model claude-sonnet-4] [--max-delta-tokens 500] [--max-cost-usd 50] [--min-prefix-pct 80] [--ci] [--markdown] [--json]
  contextdiff <refA..refB> [--model claude-sonnet-4] [--max-delta-tokens 500] [--max-cost-usd 50] [--min-prefix-pct 80] [--ci] [--markdown] [--json]
  contextdiff --demo [--model claude-sonnet-4] [--ci] [--max-cost-usd 50] [--min-prefix-pct 80] [--markdown] [--json]`);
    return;
  }

  const isJson = args.includes("--json");
  const isMarkdown = args.includes("--markdown");
  const isCi = args.includes("--ci");
  const model = argVal(args, "--model");
  const numArg = (flag: string): number | undefined => {
    const raw = argVal(args, flag);
    return raw !== undefined && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
  };
  const gates: GateOptions = {
    maxDeltaTokens: numArg("--max-delta-tokens"),
    maxCostUsd: numArg("--max-cost-usd"),
    minPrefixPct: numArg("--min-prefix-pct"),
  };

  if (args.includes("--demo")) {
    runDemo(isJson, model, isMarkdown, isCi, gates);
    return;
  }

  const flagsWithValues = new Set(["--model", "--max-delta-tokens", "--max-cost-usd", "--min-prefix-pct"]);
  const positionals = args.filter((a, i) => !a.startsWith("-") && !flagsWithValues.has(args[i - 1] ?? ""));

  let report;
  if (positionals.length === 1 && positionals[0].includes("..")) {
    const [refA, refB] = positionals[0].split("..");
    report = diffContextBundles(
      loadContextBundleFromGitRef(refA || "HEAD~1"),
      loadContextBundleFromGitRef(refB || "HEAD"),
      { model }
    );
  } else if (positionals.length >= 2) {
    report = diffContextBundles(
      loadContextBundle(positionals[0]),
      loadContextBundle(positionals[1]),
      { model }
    );
  } else {
    console.error("Error: provide <beforeDir> <afterDir>, <refA..refB>, or --demo");
    process.exitCode = 2;
    return;
  }

  console.log(
    isJson
      ? JSON.stringify(report, null, 2)
      : isMarkdown
        ? renderDiffMarkdown(report)
        : renderDiffTerminal(report)
  );

  if (isCi) {
    const gate = evaluateGates(report, gates);
    if (!gate.passed) {
      if (!isJson) console.error(`\nCI Gate FAILED:\n${gate.failures.map((f) => `  - ${f}`).join("\n")}`);
      process.exitCode = 1;
    }
  }
}

main();
