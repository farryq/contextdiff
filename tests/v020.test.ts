import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffContextBundles, loadContextBundleFromGitRef, renderDiffMarkdown } from "../src/index.js";

describe("contextdiff v0.2.0 — git ref diff & Markdown PR comment renderer", () => {
  it("diffs two git commits directly and renders Markdown PR table", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-git-"));
    try {
      const git = (args: string[]) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
      git(["init", "-b", "main"]);
      git(["config", "user.name", "test"]);
      git(["config", "user.email", "test@example.com"]);

      fs.writeFileSync(path.join(tmp, "CLAUDE.md"), "# Rules\nKeep diffs small.\n", "utf8");
      git(["add", "."]);
      git(["commit", "-m", "v1"]);

      fs.writeFileSync(path.join(tmp, "CLAUDE.md"), "# Rules\nKeep diffs small.\n" + "Add unit tests. ".repeat(15), "utf8");
      fs.writeFileSync(path.join(tmp, "mcp.json"), JSON.stringify({ mcpServers: { docs: {} } }), "utf8");
      git(["add", "."]);
      git(["commit", "-m", "v2"]);

      const report = diffContextBundles(
        loadContextBundleFromGitRef("HEAD~1", tmp),
        loadContextBundleFromGitRef("HEAD", tmp),
        { model: "claude-sonnet-4" }
      );
      expect(report.deltaTokens).toBeGreaterThan(50);
      expect(report.mcpServersAdded).toEqual(["docs"]);

      const md = renderDiffMarkdown(report);
      expect(md).toContain("### 🤖 contextdiff Report");
      expect(md).toContain("| **Total Tokens** |");
      expect(md).toContain("`mcp.json`");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
