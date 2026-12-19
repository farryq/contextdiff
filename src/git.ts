import { execFileSync } from "node:child_process";
import path from "node:path";
import { classifyContextArea, estimateTokens, type ContextAsset } from "./diff.js";

export function loadContextBundleFromGitRef(ref: string, cwd = process.cwd()): Map<string, ContextAsset> {
  const map = new Map<string, ContextAsset>();
  const rawList = execFileSync("git", ["ls-tree", "-r", "--name-only", ref], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });

  const paths = rawList
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const relPath of paths) {
    const normalized = relPath.replace(/\\/g, "/");
    const area = classifyContextArea(normalized);
    if (!area) continue;
    try {
      const content = execFileSync("git", ["show", `${ref}:${normalized}`], {
        cwd,
        encoding: "utf8",
        maxBuffer: 2 * 1024 * 1024,
      });
      map.set(path.posix.normalize(normalized), {
        relPath: path.posix.normalize(normalized),
        area,
        tokens: estimateTokens(content),
        bytes: Buffer.byteLength(content, "utf8"),
        content,
      });
    } catch {
      // skip unreadable blob
    }
  }

  return map;
}
