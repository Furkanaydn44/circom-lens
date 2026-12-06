/** Compare two analyses of a circuit: total deltas plus a ranked, bounded list of changed components or templates. */
import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";

import { analyzeCircuit, type Analysis, type CircuitTotals } from "../breakdown/index.js";
import type { Optimization } from "../circom/index.js";
import { CircomLensError, CompileError, GitRefError } from "../errors.js";
import { materializeAtRef, type Materialized } from "../git/index.js";
import { groupTemplates, parseAnonymous, templateLabel } from "../templates/index.js";
import type { ComponentNode } from "../tree/index.js";

export interface DiffSide {
  instances: number;
  self: number;
  cumulative: number;
  nonLinear: number;
}

export interface DiffRow {
  /** Instance path, or template name. */
  key: string;
  /** null for template rows. */
  depth: number | null;
  status: "added" | "removed" | "changed";
  before: DiffSide | null;
  after: DiffSide | null;
  /** after.nonLinear - before.nonLinear; a missing side counts as 0. */
  deltaNonLinear: number;
  /** Same, for cumulative. */
  delta: number;
}

export interface DiffResult {
  summary: string;
  attribution: "heuristic";
  optimization: Optimization;
  groupBy: "instance" | "template";
  before: { source: string; totals: CircuitTotals };
  after: { source: string; totals: CircuitTotals };
  totalDelta: {
    constraints: number;
    nonLinear: number;
    /** delta / before * 100, one decimal; null when before is 0. */
    constraintsPercent: number | null;
    nonLinearPercent: number | null;
  };
  rows: DiffRow[];
  truncated: boolean;
  omittedRows: number;
  /** Template mode: why some names could not be resolved, both sides, deduplicated (at most 10). Empty otherwise. */
  templateNameIssues: string[];
}

export interface DiffOptions {
  /** Maximum rows; default 15. */
  topN?: number;
  /** Deepest component level shown for instance rows ("main" is 0); default 3. */
  maxDepth?: number;
  groupBy?: "instance" | "template";
}

interface Entry {
  /** The path to display (the instance path; for template rows, the name). */
  display: string;
  depth: number | null;
  side: DiffSide;
}

/**
 * Match key of each child segment. Anonymous components are named by their
 * source position (`Mul_9_254`), which any edit above them shifts, so they are
 * keyed as `<Template>#anon<k>`: k-th distinct anonymous `<Template>` among the
 * siblings, in source order. Index suffixes (`[0]`) are kept.
 */
function childKeys(children: readonly ComponentNode[]): string[] {
  const parts = children.map((c) => {
    const segment = c.path.slice(c.path.lastIndexOf(".") + 1);
    const bracket = segment.indexOf("[");
    const variable = bracket < 0 ? segment : segment.slice(0, bracket);
    return { segment, variable, suffix: bracket < 0 ? "" : segment.slice(bracket), anon: parseAnonymous(variable) };
  });
  const ordinal = new Map<string, number>(); // anonymous variable -> k
  const byTemplate = new Map<string, { variable: string; line: number; offset: number }[]>();
  for (const p of parts) {
    if (p.anon === null) continue;
    const list = byTemplate.get(p.anon.template) ?? [];
    if (!list.some((x) => x.variable === p.variable)) list.push({ variable: p.variable, ...p.anon });
    byTemplate.set(p.anon.template, list);
  }
  for (const list of byTemplate.values()) {
    list.sort((a, b) => a.line - b.line || a.offset - b.offset);
    list.forEach((x, k) => ordinal.set(x.variable, k));
  }
  return parts.map((p) =>
    p.anon === null ? p.segment : `${p.anon.template}#anon${ordinal.get(p.variable)!}${p.suffix}`,
  );
}

function instanceEntries(tree: ComponentNode): Map<string, Entry> {
  const out = new Map<string, Entry>();
  const visit = (n: ComponentNode, key: string) => {
    out.set(key, {
      display: n.path,
      depth: n.depth,
      side: { instances: 1, self: n.self, cumulative: n.cumulative, nonLinear: n.cumulativeNonLinear },
    });
    const keys = childKeys(n.children);
    n.children.forEach((c, i) => visit(c, `${key}.${keys[i]!}`));
  };
  visit(tree, tree.path);
  return out;
}

function templateEntries(analysis: Analysis): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const r of groupTemplates(analysis, "name")) {
    out.set(r.template, {
      display: r.template,
      depth: null,
      side: { instances: r.instances, self: r.self, cumulative: r.cumulative, nonLinear: r.nonLinear },
    });
  }
  return out;
}

function sameSide(a: DiffSide, b: DiffSide): boolean {
  return a.instances === b.instances && a.self === b.self && a.cumulative === b.cumulative && a.nonLinear === b.nonLinear;
}

/** "+5", "−3" (U+2212), "0". */
function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
}

function percentOf(delta: number, before: number): number | null {
  return before === 0 ? null : Math.round((delta / before) * 1000) / 10;
}

function change(label: string, before: number, after: number): string {
  const p = percentOf(after - before, before);
  const pct = p === null ? "" : `, ${signed(p)}%`;
  return `${label} ${before} → ${after} (${signed(after - before)}${pct})`;
}

function byRank(a: DiffRow, b: DiffRow): number {
  return (
    Math.abs(b.deltaNonLinear) - Math.abs(a.deltaNonLinear) ||
    Math.abs(b.delta) - Math.abs(a.delta) ||
    (a.depth ?? Infinity) - (b.depth ?? Infinity) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

/** Diff two analyses of the same optimization level, by instance path or by template name. */
export function diffAnalyses(before: Analysis, after: Analysis, opts: DiffOptions = {}): DiffResult {
  const topN = opts.topN ?? 15;
  const maxDepth = opts.maxDepth ?? 3;
  const groupBy = opts.groupBy ?? "instance";
  if (!Number.isInteger(topN) || topN < 1) throw new RangeError(`topN must be an integer >= 1, got ${topN}`);
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError(`maxDepth must be an integer >= 0, got ${maxDepth}`);
  }
  if (before.optimization !== after.optimization) {
    throw new CircomLensError(
      `cannot diff an ${before.optimization} analysis against an ${after.optimization} analysis; ` +
        "compile both at the same level",
    );
  }

  const entries = (a: Analysis) => (groupBy === "template" ? templateEntries(a) : instanceEntries(a.tree));
  const b = entries(before);
  const a = entries(after);
  const changed: DiffRow[] = [];
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const pre = b.get(key);
    const post = a.get(key);
    if (pre !== undefined && post !== undefined && sameSide(pre.side, post.side)) continue;
    const status = pre === undefined ? "added" : post === undefined ? "removed" : "changed";
    changed.push({
      key: (post ?? pre)!.display,
      depth: (post ?? pre)!.depth,
      status,
      before: pre?.side ?? null,
      after: post?.side ?? null,
      deltaNonLinear: (post?.side.nonLinear ?? 0) - (pre?.side.nonLinear ?? 0),
      delta: (post?.side.cumulative ?? 0) - (pre?.side.cumulative ?? 0),
    });
  }
  changed.sort(byRank);
  const rows = changed.filter((r) => r.depth === null || r.depth <= maxDepth).slice(0, topN);

  const bt = before.totals;
  const at = after.totals;
  const opt = before.optimization;
  let summary: string;
  if (changed.length === 0) {
    summary = `no constraint changes (${bt.nonLinear} non-linear, ${bt.constraints} total) at ${opt}`;
  } else {
    // The root (main, or main's template) always carries the total change; name what is below it.
    const rootKeys = new Set(["main"]);
    if (groupBy === "template") {
      for (const x of [before, after]) rootKeys.add(templateLabel(x, x.tree.templateId));
    }
    const top = changed.find((r) => !rootKeys.has(r.key)) ?? changed[0]!;
    const what = top.deltaNonLinear !== 0 ? `${signed(top.deltaNonLinear)} non-linear` : `${signed(top.delta)} total`;
    summary =
      `${change("non-linear", bt.nonLinear, at.nonLinear)}; ${change("total", bt.constraints, at.constraints)} ` +
      `at ${opt}; biggest change: ${top.key} (${what})`;
  }

  return {
    summary: `${summary} [heuristic attribution]`,
    attribution: "heuristic",
    optimization: opt,
    groupBy,
    before: { source: before.source, totals: bt },
    after: { source: after.source, totals: at },
    totalDelta: {
      constraints: at.constraints - bt.constraints,
      nonLinear: at.nonLinear - bt.nonLinear,
      constraintsPercent: percentOf(at.constraints - bt.constraints, bt.constraints),
      nonLinearPercent: percentOf(at.nonLinear - bt.nonLinear, bt.nonLinear),
    },
    rows,
    truncated: changed.length > rows.length,
    omittedRows: changed.length - rows.length,
    templateNameIssues:
      groupBy === "template"
        ? [...new Set([...before.templateNameIssues, ...after.templateNameIssues])].slice(0, 10)
        : [],
  };
}

export type CompareOptions = {
  after: string;
  /** Default "O0"; both sides are compiled at this level. */
  optimization?: Optimization;
  includeDirs?: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
  /** Per-compile limit; see CompileOptions.timeoutMs. */
  timeoutMs?: number;
  /**
   * With gitRef: called on the materialized "before" side before circom runs on it, so a caller can
   * vet it (the MCP server confines its includes). Its errors are reported like other ref-side errors.
   */
  checkBefore?: (old: Materialized) => Promise<void>;
} & DiffOptions &
  ({ before: string; gitRef?: never } | { gitRef: string; before?: never });

/** Compile and diff two circuits, or one circuit against its version at a git ref. */
export async function compareCircuits(opts: CompareOptions): Promise<DiffResult> {
  const optimization = opts.optimization ?? "O0";
  const includeDirs = opts.includeDirs ?? [];
  const base = {
    optimization,
    env: opts.env ?? process.env,
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
  };
  const diffOpts: DiffOptions = {};
  if (opts.topN !== undefined) diffOpts.topN = opts.topN;
  if (opts.maxDepth !== undefined) diffOpts.maxDepth = opts.maxDepth;
  if (opts.groupBy !== undefined) diffOpts.groupBy = opts.groupBy;

  const after = await analyzeCircuit({ ...base, source: opts.after, includeDirs });
  if (opts.gitRef === undefined) {
    const before = await analyzeCircuit({ ...base, source: opts.before!, includeDirs });
    return diffAnalyses(before, after, diffOpts);
  }
  const old = await materializeAtRef({ source: opts.after, ref: opts.gitRef, includeDirs });
  // Errors on the ref side name "<ref>:<path>", not a temp path that is gone by the time they are read.
  try {
    // Both spellings: the scanner reports real paths, and tmpdir may itself be a symlink (macOS /var).
    const realTree = await realpath(old.tree);
    const unmap = (text: string) =>
      [old.tree, realTree].reduce((t, dir) => t.split(`${dir}${sep}`).join(`${opts.gitRef}:`), text);
    let before: Analysis;
    try {
      // Compile the real path: for a committed symlink, circom would look up includes next to the link,
      // so checking and compiling one and the same path keeps the two in step.
      const source = await realpath(old.source).catch((err: unknown) => {
        throw new GitRefError(`${old.label} cannot be resolved (a dangling symlink?): ${(err as Error).message}`);
      });
      if (opts.checkBefore !== undefined) await opts.checkBefore({ ...old, source });
      before = await analyzeCircuit({ ...base, source, includeDirs: old.includeDirs });
    } catch (err) {
      if (err instanceof CompileError) {
        const diagnostics = err.diagnostics.map((d) => ({ ...d, file: d.file === null ? null : unmap(d.file) }));
        throw new CompileError(unmap(err.message), diagnostics);
      }
      if (err instanceof CircomLensError) err.message = unmap(err.message);
      throw err;
    }
    return diffAnalyses({ ...before, source: old.label }, { ...after, source: resolve(opts.after) }, diffOpts);
  } finally {
    await old.cleanup();
  }
}
