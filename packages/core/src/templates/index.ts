/**
 * Template names for .sym template ids (recovered from the source scan), and
 * constraint totals grouped by template. Rules: docs/attribution.md, "Template names".
 */
import { ROOT, splitPath, type ComponentIndex } from "../attribute/index.js";
import type { Analysis, CircuitTotals } from "../breakdown/index.js";
import type { Optimization } from "../circom/index.js";
import { InvariantError } from "../errors.js";
import type { SourceScan } from "../source/index.js";
import type { ComponentNode } from "../tree/index.js";

const ANONYMOUS_RE = /^([A-Za-z_$][\w$]*)_(\d+)_(\d+)$/;

/** circom names an anonymous component `<Template>_<line>_<offset>`; parse that, or null. */
export function parseAnonymous(variable: string): { template: string; line: number; offset: number } | null {
  const m = ANONYMOUS_RE.exec(variable);
  return m === null ? null : { template: m[1]!, line: Number(m[2]), offset: Number(m[3]) };
}
export const NO_TEMPLATE = "(no template)";

/** Map each templateId to a template name where the source scan determines it unambiguously. */
export function resolveTemplateNames(
  index: ComponentIndex,
  scan: SourceScan,
): { names: Map<number, string>; issues: string[] } {
  const issues = [...scan.issues];
  const explained = new Set<string>(); // one issue per (parent template, variable)
  const explain = (parent: string, variable: string, text: string) => {
    const key = `${parent}\0${variable}`;
    if (explained.has(key)) return;
    explained.add(key);
    issues.push(text);
  };
  const byPath = new Map<string, string | null>();
  const nameOf = (path: string): string | null => {
    const known = byPath.get(path);
    if (known !== undefined) return known;
    let name: string | null = null;
    if (path === ROOT) name = scan.mainTemplate;
    else {
      const dot = path.lastIndexOf(".");
      const parent = nameOf(path.slice(0, dot));
      const segment = path.slice(dot + 1);
      const variable = segment.replace(/\[.*$/, "");
      const vars = parent === null ? undefined : scan.templates.get(parent);
      const candidates = vars?.get(variable);
      if (candidates !== undefined) {
        if (candidates.length === 1) name = candidates[0]!;
        else {
          explain(
            parent!,
            variable,
            `"${variable}" in template ${parent} is assigned several templates: ${candidates.join(", ")} (e.g. ${path})`,
          );
        }
      } else if (parent !== null) {
        // Anonymous components in a loop carry an index too: `Mul_24_471[0]`.
        const anon = ANONYMOUS_RE.exec(variable);
        if (anon !== null && scan.templates.has(anon[1]!)) name = anon[1]!;
        else explain(parent, variable, `no component assignment for "${variable}" found in template ${parent} (e.g. ${path})`);
      }
    }
    byPath.set(path, name);
    return name;
  };

  const seen = new Map<number, string | null>(); // null = conflicting names
  for (const [path, { templateId }] of index.instances) {
    if (splitPath(path)[0] !== ROOT) continue;
    const name = nameOf(path);
    if (name === null) continue;
    const prev = seen.get(templateId);
    if (prev === undefined) seen.set(templateId, name);
    else if (prev !== null && prev !== name) {
      seen.set(templateId, null);
      issues.push(`templateId ${templateId} resolves to both ${[prev, name].sort().join(" and ")}`);
    }
  }
  const names = new Map<number, string>();
  for (const [id, name] of seen) if (name !== null) names.set(id, name);
  return { names, issues };
}

export interface TemplateRow {
  /** Resolved name, `template#<id>` when unresolved, or "(no template)". */
  template: string;
  /** null only for "(no template)"; the smallest merged id when grouping by name. */
  templateId: number | null;
  instances: number;
  self: number;
  selfNonLinear: number;
  /** Summed over outermost instances only, so nested instances of one template count once. */
  cumulative: number;
  /** Cumulative non-linear, same rule. */
  nonLinear: number;
  /** nonLinear / total non-linear * 100, one decimal. */
  percent: number;
  /** selfNonLinear / total non-linear * 100, one decimal: the share this template generates itself. */
  selfPercent: number;
  /** Lexicographically smallest instance path. */
  example: string;
  /**
   * Distinct templateIds merged into this row: circom gives each parameter instantiation
   * (Num2Bits(252), Num2Bits(253)) its own id. 1 for "(no template)" and unresolved ids.
   */
  variants: number;
}

export interface TemplateBreakdownResult {
  summary: string;
  attribution: "heuristic";
  optimization: Optimization;
  circomVersion: string;
  totals: CircuitTotals;
  groupBy: "template";
  /** How rows are ranked; see TemplateSort. */
  sort: TemplateSort;
  rows: TemplateRow[];
  truncated: boolean;
  omittedRows: number;
  /** Groups whose name could not be resolved. */
  unnamedTemplates: number;
  /** Why some names could not be resolved (bounded). */
  templateNameIssues: string[];
}

/** Display name of a template id: its resolved name, `template#<id>`, or NO_TEMPLATE for null. */
export function templateLabel(analysis: Analysis, templateId: number | null): string {
  if (templateId === null) return NO_TEMPLATE;
  return analysis.templateNames.get(templateId) ?? `template#${templateId}`;
}

/** "cumulative" counts a template's subcomponents too; "self" only the constraints it generates itself. */
export type TemplateSort = "cumulative" | "self";

const bySelf = (a: TemplateRow, b: TemplateRow): number =>
  b.selfNonLinear - a.selfNonLinear ||
  b.self - a.self ||
  (a.template < b.template ? -1 : a.template > b.template ? 1 : 0) ||
  (a.templateId ?? -1) - (b.templateId ?? -1);

/** Group the component tree by template. key "id" groups by templateId; "name" merges ids with the same name. */
export function groupTemplates(analysis: Analysis, key: "id" | "name"): TemplateRow[] {
  const { totals } = analysis;
  const groups = new Map<string, TemplateRow>();
  const ids = new Map<string, Set<number | null>>();
  const keyOf = (n: ComponentNode) =>
    key === "name" || n.templateId === null ? templateLabel(analysis, n.templateId) : `#${n.templateId}`;

  const active = new Map<string, number>();
  const visit = (n: ComponentNode): void => {
    const k = keyOf(n);
    let row = groups.get(k);
    if (row === undefined) {
      row = {
        template: templateLabel(analysis, n.templateId),
        templateId: n.templateId,
        instances: 0,
        self: 0,
        selfNonLinear: 0,
        cumulative: 0,
        nonLinear: 0,
        percent: 0,
        selfPercent: 0,
        example: n.path,
        variants: 0,
      };
      groups.set(k, row);
      ids.set(k, new Set());
    }
    ids.get(k)!.add(n.templateId);
    row.instances++;
    row.self += n.self;
    row.selfNonLinear += n.selfNonLinear;
    if (n.path < row.example) row.example = n.path;
    if (n.templateId !== null && (row.templateId === null || n.templateId < row.templateId)) {
      row.templateId = n.templateId;
    }
    const depth = active.get(k) ?? 0;
    if (depth === 0) {
      row.cumulative += n.cumulative;
      row.nonLinear += n.cumulativeNonLinear;
    }
    active.set(k, depth + 1);
    for (const child of n.children) visit(child);
    active.set(k, depth);
  };
  visit(analysis.tree);

  for (const [k, row] of groups) row.variants = ids.get(k)!.size;
  const rows = [...groups.values()];
  const selfSum = rows.reduce((s, r) => s + r.self, 0);
  if (selfSum !== totals.constraints) {
    throw new InvariantError(`template groups add up to ${selfSum} constraints, expected ${totals.constraints}`);
  }
  const share = (n: number) => (totals.nonLinear === 0 ? 0 : Math.round((n / totals.nonLinear) * 1000) / 10);
  for (const r of rows) {
    r.percent = share(r.nonLinear);
    r.selfPercent = share(r.selfNonLinear);
  }
  return rows.sort(
    (a, b) =>
      b.nonLinear - a.nonLinear ||
      b.cumulative - a.cumulative ||
      (a.template < b.template ? -1 : a.template > b.template ? 1 : 0) ||
      (a.templateId ?? -1) - (b.templateId ?? -1),
  );
}

/** Ranked, top-N view of the constraints grouped by template name, with a one-line summary. */
export function templateBreakdown(
  analysis: Analysis,
  opts: { topN?: number; sort?: TemplateSort } = {},
): TemplateBreakdownResult {
  const topN = opts.topN ?? 15;
  const sort = opts.sort ?? "cumulative";
  if (!Number.isInteger(topN) || topN < 1) throw new RangeError(`topN must be an integer >= 1, got ${topN}`);

  // By name: parameter variants of one template share a row (see TemplateRow.variants).
  const all = groupTemplates(analysis, "name");
  if (sort === "self") all.sort(bySelf);
  const rows = all.slice(0, topN);
  const unnamedTemplates = all.filter((r) => r.template.startsWith("template#")).length;

  // main's group always holds 100%; the interesting one is the heaviest group below it. Compared by
  // name: a merged row's templateId is its smallest id, which need not be main's.
  const rootLabel = templateLabel(analysis, analysis.tree.templateId);
  const opt = analysis.optimization;
  let summary: string;
  if (sort === "self") {
    // Self counts do not nest, so main's template competes like any other.
    const top = all.find((r) => r.self > 0);
    summary =
      top === undefined
        ? `${all.length} templates; no constraints at ${opt}`
        : `${all.length} templates; most own constraints: ${top.template} ×${top.instances} ` +
          `(${top.selfPercent}% of non-linear) at ${opt}`;
  } else {
    const heaviest = all.find((r) => r.template !== rootLabel && r.cumulative > 0);
    summary =
      heaviest === undefined
        ? `${all.length} templates; no constraints outside main's template at ${opt}`
        : `${all.length} templates; heaviest: ${heaviest.template} ×${heaviest.instances} ` +
          `(${heaviest.percent}% of non-linear) at ${opt}`;
  }
  if (unnamedTemplates > 0) summary += `; ${unnamedTemplates} unnamed`;

  return {
    summary: `${summary} [heuristic attribution]`,
    attribution: "heuristic",
    optimization: opt,
    circomVersion: analysis.circomVersion,
    totals: analysis.totals,
    groupBy: "template",
    sort,
    rows,
    truncated: all.length > rows.length,
    omittedRows: all.length - rows.length,
    unnamedTemplates,
    templateNameIssues: analysis.templateNameIssues,
  };
}
