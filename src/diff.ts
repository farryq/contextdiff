import fs from "node:fs";
import path from "node:path";

export type ContextArea = "rules" | "prompts" | "mcp" | "schemas";

export interface ContextAsset {
  relPath: string;
  area: ContextArea;
  tokens: number;
  bytes: number;
  content: string;
}

export interface FileDelta {
  relPath: string;
  area: ContextArea;
  status: "added" | "removed" | "modified" | "unchanged";
  beforeTokens: number;
  afterTokens: number;
  deltaTokens: number;
  sharedPrefixPct: number;
}

export interface ContextDiffReport {
  model: string;
  beforeTotalTokens: number;
  afterTotalTokens: number;
  deltaTokens: number;
  deltaPct: number;
  addedFiles: number;
  removedFiles: number;
  modifiedFiles: number;
  estimatedDeltaUsdPer10kTurns: number;
  areaDeltas: Record<ContextArea, { beforeTokens: number; afterTokens: number; deltaTokens: number }>;
  mcpServersAdded: string[];
  mcpServersRemoved: string[];
  files: FileDelta[];
}

export const MODEL_INPUT_PRICE_PER_1M: Record<string, number> = {
  "claude-sonnet-4": 3.0,
  "claude-opus-4": 15.0,
  "claude-haiku-3-5": 0.8,
  "gpt-4.1": 2.0,
  "gpt-4o": 2.5,
  "gpt-4o-mini": 0.15,
  "gemini-2.5-pro": 1.25,
};

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", ".venv", "__pycache__"]);

export function estimateTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 3.8);
}

export function classifyContextArea(relPath: string): ContextArea | null {
  const lowerRel = relPath.toLowerCase();
  const base = path.basename(lowerRel);

  if (
    base === "mcp.json" ||
    base === ".mcp.json" ||
    base === "claude_desktop_config.json" ||
    base === "mcp.config.json"
  ) {
    return "mcp";
  }

  if (
    base === "claude.md" ||
    base === "agents.md" ||
    base === ".cursorrules" ||
    base === "skill.md" ||
    base === "copilot-instructions.md"
  ) {
    return "rules";
  }

  if (
    base.endsWith(".prompt") ||
    (lowerRel.includes("prompt") && (base.endsWith(".md") || base.endsWith(".txt")))
  ) {
    return "prompts";
  }

  if (base.endsWith(".json") && (base.includes("schema") || base.includes("tools"))) {
    return "schemas";
  }

  return null;
}

function walkFiles(dir: string, out: string[] = [], limit = 2000): string[] {
  if (out.length >= limit) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (out.length >= limit) break;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walkFiles(full, out, limit);
    } else if (ent.isFile()) {
      out.push(full);
    }
  }
  return out;
}

export function loadContextBundle(rootDir: string): Map<string, ContextAsset> {
  const absRoot = path.resolve(rootDir);
  const files = walkFiles(absRoot);
  const map = new Map<string, ContextAsset>();

  for (const full of files) {
    const rel = path.relative(absRoot, full).replace(/\\/g, "/");
    const area = classifyContextArea(rel);
    if (!area) continue;
    try {
      const stat = fs.statSync(full);
      if (stat.size > 1024 * 1024) continue;
      const content = fs.readFileSync(full, "utf8");
      map.set(rel, {
        relPath: rel,
        area,
        tokens: estimateTokens(content),
        bytes: stat.size,
        content,
      });
    } catch {
      // skip unreadable files
    }
  }

  return map;
}

function sharedPrefixPct(a: string, b: string): number {
  const base = Math.max(1, a.length);
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return Number(Math.min(100, (i / base) * 100).toFixed(1));
}

function extractMcpServerNames(bundle: Map<string, ContextAsset>): Set<string> {
  const names = new Set<string>();
  for (const asset of bundle.values()) {
    if (asset.area !== "mcp") continue;
    try {
      const parsed = JSON.parse(asset.content) as { mcpServers?: Record<string, unknown> };
      for (const name of Object.keys(parsed.mcpServers ?? {})) {
        names.add(name);
      }
    } catch {
      // ignore invalid json
    }
  }
  return names;
}

export function diffContextBundles(
  before: Map<string, ContextAsset>,
  after: Map<string, ContextAsset>,
  options: { model?: string } = {}
): ContextDiffReport {
  const model = options.model ?? "claude-sonnet-4";
  const pricePer1M = MODEL_INPUT_PRICE_PER_1M[model] ?? MODEL_INPUT_PRICE_PER_1M["claude-sonnet-4"];

  const allPaths = [...new Set([...before.keys(), ...after.keys()])].sort();
  const files: FileDelta[] = [];
  const areaDeltas: ContextDiffReport["areaDeltas"] = {
    rules: { beforeTokens: 0, afterTokens: 0, deltaTokens: 0 },
    prompts: { beforeTokens: 0, afterTokens: 0, deltaTokens: 0 },
    mcp: { beforeTokens: 0, afterTokens: 0, deltaTokens: 0 },
    schemas: { beforeTokens: 0, afterTokens: 0, deltaTokens: 0 },
  };

  let beforeTotalTokens = 0;
  let afterTotalTokens = 0;
  let addedFiles = 0;
  let removedFiles = 0;
  let modifiedFiles = 0;

  for (const relPath of allPaths) {
    const a = before.get(relPath);
    const b = after.get(relPath);
    const area = (b ?? a)!.area;
    const beforeTokens = a?.tokens ?? 0;
    const afterTokens = b?.tokens ?? 0;
    const deltaTokens = afterTokens - beforeTokens;

    beforeTotalTokens += beforeTokens;
    afterTotalTokens += afterTokens;
    areaDeltas[area].beforeTokens += beforeTokens;
    areaDeltas[area].afterTokens += afterTokens;
    areaDeltas[area].deltaTokens += deltaTokens;

    if (!a && b) {
      addedFiles++;
      files.push({ relPath, area, status: "added", beforeTokens: 0, afterTokens, deltaTokens, sharedPrefixPct: 0 });
    } else if (a && !b) {
      removedFiles++;
      files.push({ relPath, area, status: "removed", beforeTokens, afterTokens: 0, deltaTokens, sharedPrefixPct: 0 });
    } else if (a && b) {
      if (a.content === b.content) {
        files.push({ relPath, area, status: "unchanged", beforeTokens, afterTokens, deltaTokens: 0, sharedPrefixPct: 100 });
      } else {
        modifiedFiles++;
        files.push({
          relPath,
          area,
          status: "modified",
          beforeTokens,
          afterTokens,
          deltaTokens,
          sharedPrefixPct: sharedPrefixPct(a.content, b.content),
        });
      }
    }
  }

  const beforeServers = extractMcpServerNames(before);
  const afterServers = extractMcpServerNames(after);
  const mcpServersAdded = [...afterServers].filter((s) => !beforeServers.has(s)).sort();
  const mcpServersRemoved = [...beforeServers].filter((s) => !afterServers.has(s)).sort();

  const deltaTokens = afterTotalTokens - beforeTotalTokens;
  const deltaPct =
    beforeTotalTokens > 0
      ? Number(((deltaTokens / beforeTotalTokens) * 100).toFixed(1))
      : afterTotalTokens > 0
        ? 100
        : 0;
  const estimatedDeltaUsdPer10kTurns = Number((((deltaTokens * 10_000) / 1_000_000) * pricePer1M).toFixed(2));

  return {
    model,
    beforeTotalTokens,
    afterTotalTokens,
    deltaTokens,
    deltaPct,
    addedFiles,
    removedFiles,
    modifiedFiles,
    estimatedDeltaUsdPer10kTurns,
    areaDeltas,
    mcpServersAdded,
    mcpServersRemoved,
    files,
  };
}

export function renderDiffTerminal(report: ContextDiffReport): string {
  const sign = report.deltaTokens >= 0 ? "+" : "";
  const usdSign = report.estimatedDeltaUsdPer10kTurns >= 0 ? "+" : "";
  const lines = [
    `contextdiff (${report.model}) — ${report.beforeTotalTokens} -> ${report.afterTotalTokens} tok (${sign}${report.deltaTokens} tok, ${sign}${report.deltaPct}%)`,
    `  Est. Cost Delta / 10k Turns: ${usdSign}$${report.estimatedDeltaUsdPer10kTurns.toFixed(2)} | +${report.addedFiles} added · -${report.removedFiles} removed · ~${report.modifiedFiles} modified`,
    "",
    "  By Context Area:",
    ...Object.entries(report.areaDeltas).map(([area, d]) => {
      const s = d.deltaTokens >= 0 ? "+" : "";
      return `    - ${area.padEnd(8)}: ${d.beforeTokens} -> ${d.afterTokens} tok (${s}${d.deltaTokens})`;
    }),
  ];

  if (report.mcpServersAdded.length > 0 || report.mcpServersRemoved.length > 0) {
    lines.push("", "  MCP Server Changes:");
    if (report.mcpServersAdded.length > 0) lines.push(`    + added  : ${report.mcpServersAdded.join(", ")}`);
    if (report.mcpServersRemoved.length > 0) lines.push(`    - removed: ${report.mcpServersRemoved.join(", ")}`);
  }

  const changed = report.files.filter((f) => f.status !== "unchanged");
  if (changed.length > 0) {
    lines.push("", `  Changed Files (${changed.length}):`);
    for (const f of changed) {
      const s = f.deltaTokens >= 0 ? "+" : "";
      const prefixNote = f.status === "modified" ? ` · prefix reused ${f.sharedPrefixPct}%` : "";
      lines.push(`    [${f.status.toUpperCase().padEnd(8)}] ${f.relPath} (${f.beforeTokens} -> ${f.afterTokens} tok, ${s}${f.deltaTokens}${prefixNote})`);
    }
  } else {
    lines.push("", "  ✓ No AI context bundle changes detected.");
  }

  return lines.join("\n");
}

export function renderDiffMarkdown(report: ContextDiffReport): string {
  const sign = report.deltaTokens >= 0 ? "+" : "";
  const usdSign = report.estimatedDeltaUsdPer10kTurns >= 0 ? "+" : "";
  const lines = [
    `### 🤖 contextdiff Report (\`${report.model}\`)`,
    "",
    `| Metric | Before | After | Delta |`,
    `| :--- | ---: | ---: | ---: |`,
    `| **Total Tokens** | ${report.beforeTotalTokens} | ${report.afterTotalTokens} | **${sign}${report.deltaTokens} (${sign}${report.deltaPct}%)** |`,
    `| **Est. Cost / 10k Turns** | — | — | **${usdSign}$${report.estimatedDeltaUsdPer10kTurns.toFixed(2)}** |`,
    "",
    `| Area | Before | After | Delta |`,
    `| :--- | ---: | ---: | ---: |`,
    ...Object.entries(report.areaDeltas).map(([area, d]) => {
      const s = d.deltaTokens >= 0 ? "+" : "";
      return `| \`${area}\` | ${d.beforeTokens} | ${d.afterTokens} | ${s}${d.deltaTokens} |`;
    }),
  ];

  if (report.mcpServersAdded.length > 0 || report.mcpServersRemoved.length > 0) {
    lines.push("", "**MCP Server Changes:**");
    if (report.mcpServersAdded.length > 0) lines.push(`- Added: ${report.mcpServersAdded.map((s) => `\`${s}\``).join(", ")}`);
    if (report.mcpServersRemoved.length > 0) lines.push(`- Removed: ${report.mcpServersRemoved.map((s) => `\`${s}\``).join(", ")}`);
  }

  const changed = report.files.filter((f) => f.status !== "unchanged");
  if (changed.length > 0) {
    lines.push("", "| Status | File | Tokens | Prefix Reused |", "| :--- | :--- | ---: | ---: |");
    for (const f of changed) {
      const s = f.deltaTokens >= 0 ? "+" : "";
      const prefix = f.status === "modified" ? `${f.sharedPrefixPct}%` : "—";
      lines.push(`| \`${f.status}\` | \`${f.relPath}\` | ${f.beforeTokens} → ${f.afterTokens} (${s}${f.deltaTokens}) | ${prefix} |`);
    }
  } else {
    lines.push("", "No AI context bundle changes detected.");
  }

  return lines.join("\n");
}

export interface GateOptions {
  maxDeltaTokens?: number;
  maxCostUsd?: number;
  minPrefixPct?: number;
}

export interface GateResult {
  passed: boolean;
  failures: string[];
}

export function evaluateGates(report: ContextDiffReport, options: GateOptions): GateResult {
  const failures: string[] = [];
  if (options.maxDeltaTokens !== undefined && report.deltaTokens > options.maxDeltaTokens) {
    failures.push(`token delta +${report.deltaTokens} exceeds --max-delta-tokens ${options.maxDeltaTokens}`);
  }
  if (options.maxCostUsd !== undefined && report.estimatedDeltaUsdPer10kTurns > options.maxCostUsd) {
    failures.push(
      `cost delta +$${report.estimatedDeltaUsdPer10kTurns.toFixed(2)}/10k turns exceeds --max-cost-usd $${options.maxCostUsd.toFixed(2)}`
    );
  }
  if (options.minPrefixPct !== undefined) {
    for (const f of report.files) {
      if (f.status === "modified" && f.sharedPrefixPct < options.minPrefixPct) {
        failures.push(
          `${f.relPath} prefix reuse ${f.sharedPrefixPct}% is below --min-prefix-pct ${options.minPrefixPct}%`
        );
      }
    }
  }
  return { passed: failures.length === 0, failures };
}
