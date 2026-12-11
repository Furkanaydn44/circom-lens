/** End-to-end analysis (compile -> parse -> attribute -> tree) and the bounded breakdown view. */
import { resolve } from "node:path";

import { attributeConstraints, buildComponentIndex } from "../attribute/index.js";
import type { Diagnostic } from "../circom/diagnostics.js";
import { type CompileOptions, compileCircuit, type Optimization } from "../circom/index.js";
import { CompileError } from "../errors.js";
import { parseR1cs, type R1cs } from "../r1cs/index.js";
import { scanSource } from "../source/index.js";
import { checkSymMatchesR1cs, parseSym } from "../sym/index.js";
import { resolveTemplateNames } from "../templates/index.js";
import { buildTree, type ComponentNode } from "../tree/index.js";

export interface CircuitTotals {
  constraints: number;
  linear: number;
  nonLinear: number;
  wires: number;
  publicOutputs: number;
  publicInputs: number;
  privateInputs: number;
  labels: number;
}

export interface Analysis {
  source: string;
  optimization: Optimization;
  circomVersion: string;
  totals: CircuitTotals;
  tree: ComponentNode;
  warnings: Diagnostic[];
  /** templateId -> template name, for ids the source scan names unambiguously. */
  templateNames: ReadonlyMap<number, string>;
  /** Why some names could not be resolved (at most MAX_NAME_ISSUES). */
  templateNameIssues: string[];
}

const MAX_NAME_ISSUES = 10;

export interface BreakdownRow {
  path: string;
  depth: number;
  templateId: number | null;
  self: number;
  cumulative: number;
  /** Cumulative non-linear constraints: the headline metric (they drive proving cost and survive O1). */
  nonLinear: number;
  /** nonLinear / total non-linear * 100, one decimal; 0 when the circuit has no non-linear constraints. */
  percent: number;
}

export interface BreakdownResult {
  summary: string;
  attribution: "heuristic";
  optimization: Optimization;
  circomVersion: string;
  totals: CircuitTotals;
  rows: BreakdownRow[];
  /** True when rows were dropped by topN or maxDepth. */
  truncated: boolean;
  omittedRows: number;
}

export interface BreakdownOptions {
  /** Maximum rows; default 15. */
  topN?: number;
  /** Deepest component level shown ("main" is 0); default 3. */
  maxDepth?: number;
}

/** Constraint, wire and signal counts from an .r1cs header (linear constraints are counted). */
export function totalsOf(r1cs: R1cs): CircuitTotals {
  const h = r1cs.header;
  let linear = 0;
  for (let i = 0; i < h.nConstraints; i++) if (r1cs.isLinear(i)) linear++;
  return {
    constraints: h.nConstraints,
    linear,
    nonLinear: h.nConstraints - linear,
    wires: h.nWires,
    publicOutputs: h.nPubOut,
    publicInputs: h.nPubIn,
    privateInputs: h.nPrvIn,
    labels: h.nLabels,
  };
}

const MAX_DIAGNOSTICS = 10;

export interface CompileReport {
  summary: string;
  success: boolean;
  optimization: Optimization;
  /** null when compilation failed. */
  circomVersion: string | null;
  /** null when compilation failed. */
  totals: CircuitTotals | null;
  /** At most MAX_DIAGNOSTICS. */
  errors: Diagnostic[];
  /** At most MAX_DIAGNOSTICS. */
  warnings: Diagnostic[];
  omittedDiagnostics: number;
}

/**
 * Compile and report totals or circom's diagnostics. A CompileError becomes
 * `success: false`; every other CircomLensError (circom missing, timeout...) is thrown.
 */
export async function compileReport(opts: CompileOptions): Promise<CompileReport> {
  const optimization = opts.optimization ?? "O0";
  let compiled: Awaited<ReturnType<typeof compileCircuit>>;
  try {
    compiled = await compileCircuit(opts);
  } catch (err) {
    // A timeout is a CompileError without diagnostics; it is not circom rejecting the circuit.
    if (!(err instanceof CompileError) || err.diagnostics.length === 0) throw err;
    const errors = err.diagnostics.filter((d) => d.severity === "error");
    const warnings = err.diagnostics.filter((d) => d.severity === "warning");
    const shown = [errors.slice(0, MAX_DIAGNOSTICS), warnings.slice(0, MAX_DIAGNOSTICS)] as const;
    return {
      summary: err.message,
      success: false,
      optimization,
      circomVersion: null,
      totals: null,
      errors: shown[0],
      warnings: shown[1],
      omittedDiagnostics: err.diagnostics.length - shown[0].length - shown[1].length,
    };
  }
  const t = totalsOf(parseR1cs(compiled.r1cs));
  const warnings = compiled.warnings.slice(0, MAX_DIAGNOSTICS);
  return {
    summary:
      `compiled at ${compiled.optimization}: ${t.nonLinear} non-linear constraints (${t.constraints} total), ` +
      `${t.wires} wires, ${t.publicInputs} public inputs, ${t.publicOutputs} public outputs, ` +
      `${t.privateInputs} private inputs; ${compiled.warnings.length} warnings`,
    success: true,
    optimization: compiled.optimization,
    circomVersion: compiled.circomVersion,
    totals: t,
    errors: [],
    warnings,
    omittedDiagnostics: compiled.warnings.length - warnings.length,
  };
}

/** Compile a circuit and attribute its constraints to components. */
export async function analyzeCircuit(opts: CompileOptions): Promise<Analysis> {
  const compiled = await compileCircuit(opts);
  const r1cs = parseR1cs(compiled.r1cs);
  const sym = parseSym(compiled.sym);
  checkSymMatchesR1cs(r1cs, sym);
  const index = buildComponentIndex(sym);
  const tree = buildTree(r1cs, index, attributeConstraints(r1cs, index));
  const { names, issues } = resolveTemplateNames(index, await scanSource(opts.source, opts.includeDirs));
  return {
    source: resolve(opts.source),
    optimization: compiled.optimization,
    circomVersion: compiled.circomVersion,
    totals: totalsOf(r1cs),
    tree,
    warnings: compiled.warnings,
    templateNames: names,
    templateNameIssues: issues.slice(0, MAX_NAME_ISSUES),
  };
}

function flatten(node: ComponentNode, out: ComponentNode[] = []): ComponentNode[] {
  out.push(node);
  for (const child of node.children) flatten(child, out);
  return out;
}

function byRank(a: ComponentNode, b: ComponentNode): number {
  return (
    b.cumulativeNonLinear - a.cumulativeNonLinear ||
    b.cumulative - a.cumulative ||
    a.depth - b.depth ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

/** Ranked, depth-limited, top-N view of an analysis, with a one-line summary. */
export function constraintBreakdown(analysis: Analysis, opts: BreakdownOptions = {}): BreakdownResult {
  const topN = opts.topN ?? 15;
  const maxDepth = opts.maxDepth ?? 3;
  if (!Number.isInteger(topN) || topN < 1) throw new RangeError(`topN must be an integer >= 1, got ${topN}`);
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError(`maxDepth must be an integer >= 0, got ${maxDepth}`);
  }

  const { totals } = analysis;
  const all = flatten(analysis.tree);
  const eligible = all.filter((n) => n.depth <= maxDepth).sort(byRank);
  const percent = (nonLinear: number) => (totals.nonLinear === 0 ? 0 : Math.round((nonLinear / totals.nonLinear) * 1000) / 10);
  const rows = eligible.slice(0, topN).map((n) => ({
    path: n.path,
    depth: n.depth,
    templateId: n.templateId,
    self: n.self,
    cumulative: n.cumulative,
    nonLinear: n.cumulativeNonLinear,
    percent: percent(n.cumulativeNonLinear),
  }));

  // Chosen from every eligible node, not only the shown rows, so --top 1 still names it.
  const largest = eligible.find((n) => n.depth > 0 && n.cumulative > 0);
  const head = `${totals.nonLinear} non-linear constraints (${totals.constraints} total) at ${analysis.optimization}`;
  let tail: string;
  if (largest !== undefined) {
    tail = `largest component: ${largest.path} (${percent(largest.cumulativeNonLinear)}% of non-linear)`;
  } else if (analysis.tree.children.length === 0) tail = "no subcomponents";
  else if (totals.constraints === 0) tail = "no constraints";
  else {
    // Typical at O1/O2: the optimizer rewrites subcomponent constraints in main's wires.
    const hint = analysis.optimization === "O0" ? "" : " (O0 attributes more faithfully)";
    tail = `all of them attributed to main itself${hint}`;
  }
  const omittedRows = all.length - rows.length;
  return {
    summary: `${head}; ${tail} [heuristic attribution]`,
    attribution: "heuristic",
    optimization: analysis.optimization,
    circomVersion: analysis.circomVersion,
    totals,
    rows,
    truncated: omittedRows > 0,
    omittedRows,
  };
}
