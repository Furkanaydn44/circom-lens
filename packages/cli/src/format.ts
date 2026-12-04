import type { BreakdownResult } from "@circom-lens/core";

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
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
  const line = (c: string[]) =>
    c.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!))).join("  ");

  const out = [line(header), ...cells.map(line), ""];
  out.push(result.summary);
  if (result.truncated) {
    out.push(`${result.omittedRows} more components not shown (raise --top or --depth to see them).`);
  }
  out.push(result.optimization === "O0" ? FOOTER_O0 : FOOTER_OTHER, "");
  return out.join("\n");
}
