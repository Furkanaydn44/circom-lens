/**
 * The pull request report: one line per circuit, a collapsible table of the
 * changed templates (or components) for each circuit that changed, and a
 * hidden marker that identifies this action's sticky comment.
 */
import type { CircuitTotals, DiffResult, Optimization } from "@circom-lens/core";

export type CircuitReport =
  | { path: string; kind: "diff"; diff: DiffResult }
  | { path: string; kind: "new"; totals: CircuitTotals }
  | { path: string; kind: "error"; message: string };

export const MARKER_PREFIX = "<!-- circom-lens-action";

/** The hidden first line of the comment; the id keeps several comments apart. */
export function marker(commentId: string): string {
  return commentId === "" ? `${MARKER_PREFIX} -->` : `${MARKER_PREFIX}:${commentId} -->`;
}

export interface RenderOptions {
  commentId: string;
  baseSha: string;
  headSha: string;
  optimization: Optimization;
  /** GitHub rejects comments over 65536 characters. */
  maxLength?: number;
}

/** Circuit text is untrusted: no HTML, no table breaks, one line. */
function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("`", "&#96;")
    .replaceAll("|", "\\|")
    .replace(/\s*[\r\n]+\s*/g, " ");
}

function code(text: string): string {
  return `<code>${escapeText(text)}</code>`;
}

/** "+5", "−3" (U+2212), "0". */
function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
}

function percent(p: number | null): string {
  if (p === null) return "";
  return `, ${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`;
}

function change(label: string, before: number, after: number, delta: number, p: number | null): string {
  return `${label} ${before} → ${after} (${signed(delta)}${percent(p)})`;
}

function changed(diff: DiffResult): boolean {
  return diff.rows.length > 0 || diff.totalDelta.constraints !== 0 || diff.totalDelta.nonLinear !== 0;
}

function sizes(t: CircuitTotals): string {
  return `${t.nonLinear} non-linear, ${t.constraints} total`;
}

function block(report: CircuitReport): string {
  if (report.kind === "error") return `- ⚠️ ${code(report.path)}: could not analyze: ${escapeText(report.message)}`;
  if (report.kind === "new") return `- ${code(report.path)}: new circuit (${sizes(report.totals)})`;
  const { diff } = report;
  if (!changed(diff)) return `- ${code(report.path)}: no change (${sizes(diff.after.totals)})`;
  const { before, after, totalDelta } = diff;
  const headline =
    `${change("non-linear", before.totals.nonLinear, after.totals.nonLinear, totalDelta.nonLinear, totalDelta.nonLinearPercent)}; ` +
    change("total", before.totals.constraints, after.totals.constraints, totalDelta.constraints, totalDelta.constraintsPercent);
  const lines = [`<details><summary>${code(report.path)}: ${headline}</summary>`, ""];
  if (diff.rows.length > 0) {
    lines.push(
      `| ${diff.groupBy === "template" ? "template" : "component"} | NL before | NL after | Δ NL | Δ total | status |`,
      "|---|--:|--:|--:|--:|---|",
    );
    for (const r of diff.rows) {
      const nl = (s: typeof r.before) => (s === null ? "-" : String(s.nonLinear));
      const status = r.status === "changed" ? "" : r.status;
      lines.push(
        `| ${escapeText(r.key)} | ${nl(r.before)} | ${nl(r.after)} | ${signed(r.deltaNonLinear)} | ${signed(r.delta)} | ${status} |`,
      );
    }
    lines.push("");
  }
  if (diff.truncated) lines.push(`${diff.omittedRows} more changed rows not shown.`, "");
  lines.push("</details>");
  return lines.join("\n");
}

/** The report for all circuits, at most maxLength characters (cut at a circuit boundary). */
export function renderReport(reports: readonly CircuitReport[], opts: RenderOptions): string {
  const maxLength = opts.maxLength ?? 60_000;
  const head = `${marker(opts.commentId)}\n### circom-lens: constraint changes\n`;
  const footer =
    `<sub>Compared ${opts.baseSha.slice(0, 7)} → ${opts.headSha.slice(0, 7)} at ${opts.optimization}. ` +
    "Non-linear constraints drive proving cost. Attribution of constraints to templates is heuristic. " +
    "Made with [circom-lens](https://github.com/Furkanaydn44/circom-lens).</sub>\n";

  // Consecutive list items share one list; a details block stands apart.
  const blocks = reports.map(block);
  const assemble = (shown: number, note: string) => {
    let body = "";
    blocks.slice(0, shown).forEach((b, i) => {
      if (i > 0) body += b.startsWith("- ") && blocks[i - 1]!.startsWith("- ") ? "\n" : "\n\n";
      body += b;
    });
    return `${head}\n${body}\n${note}\n${footer}`;
  };

  let text = assemble(blocks.length, "");
  for (let shown = blocks.length - 1; text.length > maxLength && shown >= 0; shown--) {
    const note = `\n_Report truncated (${blocks.length - shown} circuits not shown; see the job summary)._\n`;
    text = assemble(shown, note);
  }
  return text;
}
