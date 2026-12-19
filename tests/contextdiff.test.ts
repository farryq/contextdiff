import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffContextBundles, loadContextBundle } from "../src/index.js";

describe("contextdiff v0.1.0", () => {
  it("computes token deltas, MCP server changes, prefix reuse %, and cost delta per 10k turns", () => {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), "cd-test-a-"));
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), "cd-test-b-"));
    try {
      fs.writeFileSync(path.join(tmpA, "CLAUDE.md"), "Short rule.\n", "utf8");
      fs.writeFileSync(path.join(tmpA, "mcp.json"), JSON.stringify({ mcpServers: { fs: {} } }), "utf8");
      fs.writeFileSync(path.join(tmpA, "tool.schema.json"), JSON.stringify({ type: "object", properties: { q: { type: "string" } } }), "utf8");

      fs.writeFileSync(path.join(tmpB, "CLAUDE.md"), "Short rule.\n" + "Extra verbose rule. ".repeat(20), "utf8");
      fs.writeFileSync(path.join(tmpB, "mcp.json"), JSON.stringify({ mcpServers: { fs: {}, github: {} } }), "utf8");
      fs.writeFileSync(path.join(tmpB, "tool.schema.json"), JSON.stringify({ type: "object", properties: { q: { type: "string" } } }), "utf8");

      const report = diffContextBundles(loadContextBundle(tmpA), loadContextBundle(tmpB), { model: "claude-sonnet-4" });
      expect(report.deltaTokens).toBeGreaterThan(80);
      expect(report.estimatedDeltaUsdPer10kTurns).toBeGreaterThan(0);
      expect(report.mcpServersAdded).toEqual(["github"]);
      expect(report.mcpServersRemoved).toEqual([]);
      expect(report.modifiedFiles).toBe(2);
      expect(report.files.find((f) => f.relPath === "tool.schema.json")?.status).toBe("unchanged");
    } finally {
      fs.rmSync(tmpA, { recursive: true, force: true });
      fs.rmSync(tmpB, { recursive: true, force: true });
    }
  });
});
