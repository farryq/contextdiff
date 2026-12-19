import { describe, expect, it } from "vitest";
import { diffContextBundles, evaluateGates, type ContextAsset } from "../src/diff.js";

function asset(relPath: string, area: ContextAsset["area"], content: string): ContextAsset {
  return {
    relPath,
    area,
    content,
    bytes: Buffer.byteLength(content, "utf8"),
    tokens: Math.ceil(content.length / 3.8),
  };
}

describe("contextdiff v0.3.0 CI gates", () => {
  it("fails when cost delta exceeds --max-cost-usd", () => {
    const before = new Map([["CLAUDE.md", asset("CLAUDE.md", "rules", "Short rule.")]]);
    const after = new Map([["CLAUDE.md", asset("CLAUDE.md", "rules", "Short rule." + " Extra text.".repeat(200))]]);
    const report = diffContextBundles(before, after, { model: "claude-sonnet-4" });
    const res = evaluateGates(report, { maxCostUsd: 5 });
    expect(res.passed).toBe(false);
    expect(res.failures.some((f) => f.includes("--max-cost-usd"))).toBe(true);
  });

  it("fails when modified file prefix reuse drops below --min-prefix-pct", () => {
    const before = new Map([["prompts/system.md", asset("prompts/system.md", "prompts", "You are a helpful coding assistant.")] ]);
    const after = new Map([["prompts/system.md", asset("prompts/system.md", "prompts", "Date: 2026-12-20\nYou are a helpful coding assistant.")] ]);
    const report = diffContextBundles(before, after, { model: "claude-sonnet-4" });
    const res = evaluateGates(report, { minPrefixPct: 80 });
    expect(res.passed).toBe(false);
    expect(res.failures.some((f) => f.includes("--min-prefix-pct"))).toBe(true);
  });

  it("passes when all thresholds are satisfied", () => {
    const before = new Map([["CLAUDE.md", asset("CLAUDE.md", "rules", "Keep edits small and focused.")] ]);
    const after = new Map([["CLAUDE.md", asset("CLAUDE.md", "rules", "Keep edits small and focused.\nRun tests.")] ]);
    const report = diffContextBundles(before, after, { model: "claude-sonnet-4" });
    const res = evaluateGates(report, { maxDeltaTokens: 50, maxCostUsd: 10, minPrefixPct: 70 });
    expect(res.passed).toBe(true);
    expect(res.failures).toHaveLength(0);
  });
});
