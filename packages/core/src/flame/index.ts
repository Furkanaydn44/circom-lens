/**
 * A self-contained HTML flamegraph (icicle chart) of the component tree:
 * inline CSS and SVG, no scripts and no external URLs, so it can be opened
 * anywhere and attached to a PR or an issue.
 */
import { basename } from "node:path";

import { constraintBreakdown, type Analysis } from "../breakdown/index.js";
import { NO_TEMPLATE, templateLabel } from "../templates/index.js";
import type { ComponentNode } from "../tree/index.js";

export interface FlamegraphOptions {
  /** Width source; default "nonLinear", or "total" when the circuit has no non-linear constraints. */
  metric?: "nonLinear" | "total";
  /** Chart width in px; default 1200. */
  width?: number;
  /** Most rects drawn, breadth-first; default 10000. */
  maxRects?: number;
}

const ROW = 18;
const MIN_WIDTH = 0.5;
const LABEL_MIN_WIDTH = 40;
const CHAR_WIDTH = 7;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const num = (n: number) => String(Math.round(n * 100) / 100);

/** A stable hue per template label (FNV-1a), so instances of one template share a color. */
function fillOf(label: string): string {
  if (label === NO_TEMPLATE) return "hsl(0 0% 62%)";
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193);
  return `hsl(${(h >>> 0) % 360} 62% 64%)`;
}

function subtreeSize(n: ComponentNode): number {
  return 1 + n.children.reduce((s, c) => s + subtreeSize(c), 0);
}

function lastSegment(path: string): string {
  const i = path.lastIndexOf(".");
  return i === -1 ? path : path.slice(i + 1);
}

/** Render the analysis's component tree as a standalone HTML page. */
export function renderFlamegraph(analysis: Analysis, opts: FlamegraphOptions = {}): string {
  const width = opts.width ?? 1200;
  const maxRects = opts.maxRects ?? 10_000;
  if (!Number.isFinite(width) || width <= 0) throw new RangeError(`width must be a positive number, got ${width}`);
  if (!Number.isInteger(maxRects) || maxRects < 1) {
    throw new RangeError(`maxRects must be an integer >= 1, got ${maxRects}`);
  }
  const { totals } = analysis;
  const metric = opts.metric ?? (totals.nonLinear === 0 ? "total" : "nonLinear");
  const value = (n: ComponentNode) => (metric === "nonLinear" ? n.cumulativeNonLinear : n.cumulative);
  const rootValue = value(analysis.tree);
  const percent = (nl: number) => (totals.nonLinear === 0 ? 0 : Math.round((nl / totals.nonLinear) * 1000) / 10);

  const rects: string[] = [];
  let hidden = 0;
  let maxDepth = 0;
  // Breadth-first, so a rect cap drops the deepest, finest detail first.
  const queue: { node: ComponentNode; x: number; w: number }[] = [{ node: analysis.tree, x: 0, w: width }];
  for (let i = 0; i < queue.length; i++) {
    const { node, x, w } = queue[i]!;
    if (w < MIN_WIDTH || rects.length >= maxRects) {
      hidden += subtreeSize(node);
      continue;
    }
    const y = node.depth * ROW;
    maxDepth = Math.max(maxDepth, node.depth);
    const template = templateLabel(analysis, node.templateId);
    const title =
      `${node.path} ${node.templateId === null ? NO_TEMPLATE : `(${template})`}\n` +
      `non-linear: ${node.cumulativeNonLinear} (${percent(node.cumulativeNonLinear)}%)\n` +
      `total: ${node.cumulative}\nself: ${node.self}`;
    let rect =
      `<rect data-path="${esc(node.path)}" x="${num(x)}" y="${y}" width="${num(w)}" height="${ROW - 1}" ` +
      `fill="${fillOf(template)}"><title>${esc(title)}</title></rect>`;
    if (w >= LABEL_MIN_WIDTH) {
      const full = node.templateId === null ? lastSegment(node.path) : `${lastSegment(node.path)} (${template})`;
      const room = Math.floor((w - 6) / CHAR_WIDTH);
      const label = full.length > room ? `${full.slice(0, Math.max(room - 1, 0))}…` : full;
      rect += `<text x="${num(x + 3)}" y="${y + ROW - 5}">${esc(label)}</text>`;
    }
    rects.push(rect);

    const children = [...node.children].sort((a, b) => value(b) - value(a) || (a.path < b.path ? -1 : 1));
    let cx = x;
    for (const c of children) {
      const cw = rootValue === 0 ? 0 : (value(c) / rootValue) * width;
      queue.push({ node: c, x: cx, w: cw });
      cx += cw;
    }
  }

  const height = (maxDepth + 1) * ROW;
  const summary = constraintBreakdown(analysis).summary;
  const name = basename(analysis.source);
  const footer =
    hidden === 0 ? "" : `<p>${hidden} components too small or beyond the ${maxRects} limit are not drawn.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(name)} constraint flamegraph</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #1a1a1a; --muted: #555; }
@media (prefers-color-scheme: dark) { :root { --bg: #16181c; --fg: #e8e8e8; --muted: #a0a0a0; } }
body { margin: 16px; background: var(--bg); color: var(--fg); font: 14px/1.4 system-ui, sans-serif; }
h1 { font-size: 18px; margin: 0 0 4px; }
p { margin: 4px 0; }
.meta, footer { color: var(--muted); }
.chart { overflow-x: auto; margin: 12px 0; }
svg { display: block; }
rect { stroke: var(--bg); stroke-width: 0.5; }
rect:hover { stroke: var(--fg); stroke-width: 1; }
text { font: 11px ui-monospace, monospace; fill: #111; pointer-events: none; }
</style>
</head>
<body>
<h1>${esc(name)}</h1>
<p>${esc(summary)}</p>
<p class="meta">metric: ${metric === "nonLinear" ? "non-linear" : "total"} · optimization: ${analysis.optimization} · attribution: heuristic · hover a bar for counts</p>
<div class="chart">
<svg width="${num(width)}" height="${height}" viewBox="0 0 ${num(width)} ${height}" role="img" aria-label="constraint flamegraph">
${rects.join("\n")}
</svg>
</div>
<footer>${footer}<p>Generated by circom-lens. Attribution of constraints to components is heuristic.</p></footer>
</body>
</html>
`;
}
