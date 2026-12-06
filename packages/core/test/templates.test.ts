import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import {
  analyzeCircuit,
  buildComponentIndex,
  groupTemplates,
  parseSym,
  resolveTemplateNames,
  scanSource,
  templateBreakdown,
  type Analysis,
  type ComponentIndex,
  type ComponentNode,
  type SourceScan,
} from "../src/index.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "circom");
const TEMPLATES = join(FIXTURES, "templates.circom");
const templatesIndex = () => buildComponentIndex(parseSym(readFileSync(join(FIXTURES, "templates.O0.sym"), "utf8")));

function scan(mainTemplate: string, templates: Record<string, Record<string, string[]>>, issues: string[] = []): SourceScan {
  return {
    mainTemplate,
    templates: new Map(Object.entries(templates).map(([t, vars]) => [t, new Map(Object.entries(vars))])),
    issues,
    files: [],
    unresolvedIncludes: [],
  };
}

function index(instances: Record<string, number>): ComponentIndex {
  return {
    instances: new Map(Object.entries(instances).map(([p, id]) => [p, { templateId: id }])),
    ownerOfWire: () => undefined,
  };
}

describe("resolveTemplateNames", () => {
  test("resolves names from the source", async () => {
    const { names, issues } = resolveTemplateNames(templatesIndex(), await scanSource(TEMPLATES));
    expect(Object.fromEntries(names)).toEqual({ 3: "Top", 1: "Pick", 2: "Pick", 0: "Mul" });
    expect(issues).toEqual([]);
  });

  test("names anonymous components by their template prefix", () => {
    // No `m` variable in Pick, so id 0 can only be named through main.p[0].Mul_9_254.
    const s = scan("Top", { Top: { p: ["Pick"] }, Pick: {}, Mul: {} });
    expect(resolveTemplateNames(templatesIndex(), s).names.get(0)).toBe("Mul");
  });

  test("names anonymous components created in a loop (indexed segments)", () => {
    const s = scan("Top", { Top: {}, Mul: {} });
    const { names } = resolveTemplateNames(index({ main: 2, "main.Mul_24_471[0]": 0, "main.Mul_24_471[1]": 0 }), s);
    expect(names.get(0)).toBe("Mul");
  });

  test("leaves a branch-ambiguous component unnamed", () => {
    const s = scan("T", { T: { m: ["A", "B"] }, A: {}, B: {} });
    const { names } = resolveTemplateNames(index({ main: 5, "main.m": 7 }), s);
    expect(names.get(5)).toBe("T");
    expect(names.has(7)).toBe(false);
  });

  test("leaves a child of an unresolved parent unnamed", () => {
    const s = scan("T", { T: { m: ["A", "B"] }, A: { c: ["C"] }, B: { c: ["C"] }, C: {} });
    const { names } = resolveTemplateNames(index({ main: 5, "main.m": 7, "main.m.c": 9 }), s);
    expect(names.has(9)).toBe(false);
  });

  test("an id whose instances resolve to different names stays unnamed, with an issue", () => {
    const s = scan("T", { T: { a: ["A"], b: ["B"] }, A: {}, B: {} });
    const { names, issues } = resolveTemplateNames(index({ main: 5, "main.a": 7, "main.b": 7 }), s);
    expect(names.has(7)).toBe(false);
    expect(issues).toEqual(["templateId 7 resolves to both A and B"]);
  });

  test("explains an unresolved component once per template and variable", () => {
    const s = scan("T", { T: { m: ["A", "B"] }, A: {}, B: {} });
    const { issues } = resolveTemplateNames(index({ main: 5, "main.x[0]": 4, "main.x[1]": 4, "main.m": 7 }), s);
    expect(issues).toEqual([
      'no component assignment for "x" found in template T (e.g. main.x[0])',
      '"m" in template T is assigned several templates: A, B (e.g. main.m)',
    ]);
  });

  test("scan issues are carried into the resolution issues", () => {
    const s = scan("T", { T: {} }, ['include "x.circom" from /a/main.circom not found']);
    expect(resolveTemplateNames(index({ main: 5 }), s).issues).toEqual([
      'include "x.circom" from /a/main.circom not found',
    ]);
  });
});

function node(path: string, templateId: number | null, self: number, children: ComponentNode[] = []): ComponentNode {
  const cumulative = self + children.reduce((s, c) => s + c.cumulative, 0);
  return {
    path,
    depth: path.split(".").length - 1,
    templateId,
    self,
    selfNonLinear: self,
    cumulative,
    cumulativeNonLinear: cumulative,
    children,
  };
}

function analysis(tree: ComponentNode, names: Record<number, string>): Analysis {
  return {
    source: "/x/c.circom",
    optimization: "O0",
    circomVersion: "2.2.3",
    totals: {
      constraints: tree.cumulative,
      linear: 0,
      nonLinear: tree.cumulative,
      wires: 1,
      publicOutputs: 0,
      publicInputs: 0,
      privateInputs: 0,
      labels: 1,
    },
    tree,
    warnings: [],
    templateNames: new Map(Object.entries(names).map(([id, n]) => [Number(id), n])),
    templateNameIssues: [],
  };
}

describe("groupTemplates", () => {
  test("does not double count nested instances of one template", () => {
    const tree = node("main", 0, 1, [node("main.a", 0, 1, [node("main.a.b", 0, 1)])]);
    const [row] = groupTemplates(analysis(tree, { 0: "T" }), "id");
    expect(row).toMatchObject({ template: "T", templateId: 0, instances: 3, self: 3, cumulative: 3, nonLinear: 3 });
  });

  test("labels unresolved ids as template#<id> and pathless nodes as (no template)", () => {
    const tree = node("main", 0, 1, [node("main.a", 4, 2), node("main.w", null, 3)]);
    const rows = groupTemplates(analysis(tree, { 0: "T" }), "id");
    expect(rows.map((r) => [r.template, r.templateId, r.example])).toEqual([
      ["T", 0, "main"],
      ["(no template)", null, "main.w"],
      ["template#4", 4, "main.a"],
    ]);
  });

  test("ranks by non-linear, then cumulative, then name", () => {
    const tree = node("main", 0, 0, [node("main.a", 1, 5), node("main.b", 2, 5), node("main.c", 3, 7)]);
    const rows = groupTemplates(analysis(tree, { 0: "M", 1: "B", 2: "A", 3: "C" }), "id");
    expect(rows.map((r) => r.template)).toEqual(["M", "C", "A", "B"]);
  });
});

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

describe.skipIf(!hasCircom)("templateBreakdown on templates.circom", () => {
  test("group self counts sum to the total", async () => {
    const a = await analyzeCircuit({ source: TEMPLATES });
    expect(a.templateNameIssues).toEqual([]);
    const result = templateBreakdown(a);
    const mul = result.rows.find((r) => r.template === "Mul")!;
    expect(mul.instances).toBe(4);
    expect(result.rows.reduce((s, r) => s + r.self, 0)).toBe(result.totals.constraints);
    expect(result).toMatchObject({ groupBy: "template", attribution: "heuristic", optimization: "O0", unnamedTemplates: 0 });
  });

  test("merges parameter variants into one row", async () => {
    const result = templateBreakdown(await analyzeCircuit({ source: TEMPLATES }));
    const picks = result.rows.filter((r) => r.template === "Pick");
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ instances: 2, variants: 2, templateId: 1 });
    expect(result.summary).toMatch(/^3 templates; heaviest: \S+ ×\d+ \([\d.]+% of non-linear\) at O0 \[heuristic attribution\]$/);
  });

  test("key 'name' merges parameter variants", async () => {
    const rows = groupTemplates(await analyzeCircuit({ source: TEMPLATES }), "name");
    const picks = rows.filter((r) => r.template === "Pick");
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ instances: 2, templateId: 1 });
  });
});

describe("templateBreakdown", () => {
  test("keeps at most topN rows and counts unnamed groups in the summary", () => {
    const tree = node("main", 0, 1, [node("main.a", 4, 2), node("main.b", 5, 3)]);
    const result = templateBreakdown(analysis(tree, { 0: "T" }), { topN: 1 });
    expect(result.rows).toHaveLength(1);
    expect(result).toMatchObject({ truncated: true, omittedRows: 2, unnamedTemplates: 2 });
    expect(result.summary).toBe(
      "3 templates; heaviest: template#5 ×1 (50% of non-linear) at O0; 2 unnamed [heuristic attribution]",
    );
  });

  test("carries the analysis's templateNameIssues into the result", () => {
    const a = { ...analysis(node("main", 0, 1), { 0: "T" }), templateNameIssues: ["why"] };
    expect(templateBreakdown(a).templateNameIssues).toEqual(["why"]);
  });

  test("keeps different unresolved templates apart", () => {
    const tree = node("main", 0, 1, [node("main.a", 4, 2), node("main.b", 5, 3)]);
    const rows = templateBreakdown(analysis(tree, { 0: "T" })).rows;
    expect(rows.filter((r) => r.template.startsWith("template#")).map((r) => [r.template, r.variants])).toEqual([
      ["template#5", 1],
      ["template#4", 1],
    ]);
  });

  test("heaviest skips main's template by name", () => {
    // Root id 3 and child id 0 are both T (two variants); the smallest merged id (0) differs from the root's.
    const tree = node("main", 3, 0, [node("main.t", 0, 5), node("main.a", 1, 2)]);
    const result = templateBreakdown(analysis(tree, { 3: "T", 0: "T", 1: "A" }));
    expect(result.rows[0]).toMatchObject({ template: "T", variants: 2, templateId: 0 });
    expect(result.summary).toMatch(/heaviest: A ×1 /);
  });

  test("sort self ranks the template that generates the constraints first", () => {
    const s = (i: number) => node(`main.w.s[${i}]`, 2, 5);
    const tree = node("main", 0, 0, [node("main.w", 1, 1, [s(0), s(1), s(2)])]);
    const a = analysis(tree, { 0: "M", 1: "W", 2: "S" });
    const bySelf = templateBreakdown(a, { sort: "self" });
    expect(bySelf.rows.map((r) => r.template)).toEqual(["S", "W", "M"]);
    expect(bySelf.rows[0]!.selfPercent).toBe(93.8);
    expect(bySelf.sort).toBe("self");
    expect(bySelf.summary).toBe("3 templates; most own constraints: S ×3 (93.8% of non-linear) at O0 [heuristic attribution]");
    const byDefault = templateBreakdown(a);
    expect(byDefault.rows[0]!.template).toBe("M");
    expect(byDefault.sort).toBe("cumulative");
  });

  test("self sort is deterministic on ties", () => {
    const tree = node("main", 0, 0, [node("main.b", 2, 3), node("main.a", 1, 3)]);
    const rows = templateBreakdown(analysis(tree, { 0: "M", 1: "Zed", 2: "Alpha" }), { sort: "self" }).rows;
    expect(rows.map((r) => r.template)).toEqual(["Alpha", "Zed", "M"]);
  });

  test("rejects a topN below 1", () => {
    expect(() => templateBreakdown(analysis(node("main", 0, 1), { 0: "T" }), { topN: 0 })).toThrow(RangeError);
  });
});
