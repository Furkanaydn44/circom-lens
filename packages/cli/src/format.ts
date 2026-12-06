import type { BreakdownResult, DiffResult, GasEstimate, TemplateBreakdownResult } from "@circom-lens/core";

const FOOTER_O0 =
  "% = share of non-linear constraints. At O0, TOTAL includes linear constraints that O1/O2 builds mostly remove.";
const FOOTER_OTHER =
  "% = share of non-linear constraints. Attribution is heuristic; --O0 (the default) attributes most faithfully.";

type Row = BreakdownResult["rows"][number];

/**
 * Rows in tree order: each component directly under its parent, siblings in
 * rank order. Rows are a ranked top-N; since a parent's count is never below
 * its child's, every shown row's shown ancestors come before it in rank order.
 */
function treeOrder(rows: readonly Row[]): Row[] {
  const shown = new Set(rows.map((r) => r.path));
  const children = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const row of rows) {
    let parent = row.path;
    do parent = parent.slice(0, Math.max(0, parent.lastIndexOf(".")));
    while (parent !== "" && !shown.has(parent));
    if (parent === "") roots.push(row);
    else children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  const out: Row[] = [];
  const visit = (row: Row) => {
    out.push(row);
    for (const child of children.get(row.path) ?? []) visit(child);
  };
  roots.forEach(visit);
  return out;
}

/** Align columns: the ones in `leftAligned` are padded on the right, numbers on the left. */
function table(header: string[], cells: string[][], leftAligned: ReadonlySet<number>): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
  const line = (c: string[]) =>
    c
      .map((cell, i) => (leftAligned.has(i) ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!)))
      .join("  ")
      .trimEnd();
  return [line(header), ...cells.map(line)];
}

function footer(optimization: string): string {
  return optimization === "O0" ? FOOTER_O0 : FOOTER_OTHER;
}

/** Plain-text table: components in tree order, indented by depth, numbers right-aligned. */
export function formatBreakdownTable(result: BreakdownResult): string {
  const cells = treeOrder(result.rows).map((r) => [
    `${"  ".repeat(r.depth)}${r.path}`,
    String(r.nonLinear),
    r.percent.toFixed(1),
    String(r.cumulative),
    String(r.self),
  ]);
  const header = ["COMPONENT", "NON-LINEAR", "%", "TOTAL", "SELF"];
  const out = [...table(header, cells, new Set([0])), ""];
  out.push(result.summary);
  if (result.truncated) {
    out.push(`${result.omittedRows} more components not shown (raise --top or --depth to see them).`);
  }
  out.push(footer(result.optimization), "");
  return out.join("\n");
}

/** Plain-text table: template groups in rank order. */
export function formatTemplateTable(result: TemplateBreakdownResult): string {
  const cells = result.rows.map((r) => [
    r.template,
    String(r.instances),
    String(r.variants),
    String(r.nonLinear),
    r.percent.toFixed(1),
    String(r.cumulative),
    String(r.self),
    r.example,
  ]);
  const header = ["TEMPLATE", "INSTANCES", "VARIANTS", "NON-LINEAR", "%", "TOTAL", "SELF", "EXAMPLE"];
  const out = [...table(header, cells, new Set([0, 7])), ""];
  out.push(result.summary);
  if (result.truncated) out.push(`${result.omittedRows} more templates not shown (raise --top to see them).`);
  if (result.unnamedTemplates > 0) {
    out.push("Unnamed templates show as template#<id>; see templateNameIssues in --json.");
  }
  out.push(footer(result.optimization), "");
  return out.join("\n");
}

/** Plain-text gas estimate: summary, formula, assumptions, tips. */
export function formatCost(estimate: GasEstimate): string {
  const out = [estimate.summary, `formula: ${estimate.formula}`, "assumptions:"];
  for (const a of estimate.assumptions) out.push(`- ${a}`);
  for (const t of estimate.tips) out.push(`tip: ${t}`);
  out.push("");
  return out.join("\n");
}

/** "+5", "−3" (U+2212), "0". */
function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
}

/** Plain-text diff: changed rows in rank order, then the summary. */
export function formatDiffTable(result: DiffResult): string {
  const cells = result.rows.map((r) => [
    r.key,
    r.before === null ? "-" : String(r.before.nonLinear),
    r.after === null ? "-" : String(r.after.nonLinear),
    signed(r.deltaNonLinear),
    signed(r.delta),
    r.status === "changed" ? "" : r.status,
  ]);
  const first = result.groupBy === "template" ? "TEMPLATE" : "COMPONENT";
  const header = [first, "NL BEFORE", "NL AFTER", "Δ NL", "Δ TOTAL", "STATUS"];
  const out = cells.length === 0 ? [] : [...table(header, cells, new Set([0, 5])), ""];
  out.push(result.summary);
  if (result.truncated) {
    const hint = result.groupBy === "template" ? "--top" : "--top or --depth";
    out.push(`${result.omittedRows} more changed rows not shown (raise ${hint} to see them).`);
  }
  out.push("Attribution is heuristic; deltas compare the same optimization level on both sides.", "");
  return out.join("\n");
}
