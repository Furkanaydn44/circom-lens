import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import {
  CircomNotFoundError,
  analyzeCircuit,
  compileReport,
  constraintBreakdown,
  type Analysis,
  type CircuitTotals,
  type ComponentNode,
} from "../src/index.js";

function node(
  path: string,
  cumulative: number,
  children: ComponentNode[] = [],
  nonLinear = Math.floor(cumulative / 2),
): ComponentNode {
  const childSum = children.reduce((s, c) => s + c.cumulative, 0);
  return {
    path,
    depth: path.split(".").length - 1,
    templateId: null,
    self: cumulative - childSum,
    selfNonLinear: 0,
    cumulative,
    cumulativeNonLinear: nonLinear,
    children,
  };
}

function analysis(tree: ComponentNode): Analysis {
  const totals: CircuitTotals = {
    constraints: tree.cumulative,
    linear: tree.cumulative - tree.cumulativeNonLinear,
    nonLinear: tree.cumulativeNonLinear,
    wires: 1,
    publicOutputs: 0,
    publicInputs: 0,
    privateInputs: 0,
    labels: 1,
  };
  return {
    source: "/x/c.circom",
    optimization: "O1",
    circomVersion: "2.2.3",
    totals,
    tree,
    warnings: [],
    templateNames: new Map(),
    templateNameIssues: [],
  };
}

// main 100 = self 10 + a 60 (a.x 50, a.y 10) + b 30 (b.z 30 (b.z.deep 30))
const TREE = node("main", 100, [
  node("main.a", 60, [node("main.a.x", 50), node("main.a.y", 10)]),
  node("main.b", 30, [node("main.b.z", 30, [node("main.b.z.deep", 30)])]),
]);

describe("constraintBreakdown", () => {
  test("ranks rows by non-linear count, then cumulative, then depth, then path", () => {
    const result = constraintBreakdown(analysis(TREE));
    expect(result.rows.map((r) => [r.path, r.cumulative, r.percent])).toEqual([
      ["main", 100, 100],
      ["main.a", 60, 60],
      ["main.a.x", 50, 50],
      ["main.b", 30, 30],
      ["main.b.z", 30, 30],
      ["main.b.z.deep", 30, 30],
      ["main.a.y", 10, 10],
    ]);
    expect(result.rows[1]).toMatchObject({ depth: 1, self: 0, nonLinear: 30 });
    expect(result).toMatchObject({ truncated: false, omittedRows: 0, attribution: "heuristic", optimization: "O1" });
  });

  test("ranks a component with more non-linear constraints first even when its total is smaller", () => {
    const tree = node("main", 100, [node("main.a", 60, [], 10), node("main.b", 30, [], 30)], 40);
    const result = constraintBreakdown(analysis(tree));
    expect(result.rows.map((r) => [r.path, r.nonLinear, r.percent])).toEqual([
      ["main", 40, 100],
      ["main.b", 30, 75],
      ["main.a", 10, 25],
    ]);
  });

  test("breaks a non-linear tie by the larger cumulative count", () => {
    const tree = node("main", 100, [node("main.a", 20, [], 10), node("main.b", 70, [], 10)], 20);
    expect(constraintBreakdown(analysis(tree)).rows.map((r) => r.path)).toEqual(["main", "main.b", "main.a"]);
  });

  test("limits depth and counts the deeper nodes as omitted", () => {
    const result = constraintBreakdown(analysis(TREE), { maxDepth: 1 });
    expect(result.rows.map((r) => r.path)).toEqual(["main", "main.a", "main.b"]);
    expect(result).toMatchObject({ truncated: true, omittedRows: 4 });
  });

  test("keeps at most topN rows", () => {
    const result = constraintBreakdown(analysis(TREE), { topN: 2 });
    expect(result.rows.map((r) => r.path)).toEqual(["main", "main.a"]);
    expect(result).toMatchObject({ truncated: true, omittedRows: 5 });
  });

  test("summarizes the totals and the largest component", () => {
    expect(constraintBreakdown(analysis(TREE)).summary).toBe(
      "50 non-linear constraints (100 total) at O1; largest component: main.a (60% of non-linear) [heuristic attribution]",
    );
  });

  test("rounds percentages to one decimal", () => {
    const result = constraintBreakdown(analysis(node("main", 3, [node("main.a", 1, [], 1)], 3)));
    expect(result.rows[1]?.percent).toBe(33.3);
  });

  test("handles a circuit with no constraints", () => {
    const result = constraintBreakdown(analysis(node("main", 0)));
    expect(result.rows).toEqual([
      { path: "main", depth: 0, templateId: null, self: 0, cumulative: 0, nonLinear: 0, percent: 0 },
    ]);
    expect(result.summary).toBe("0 non-linear constraints (0 total) at O1; no subcomponents [heuristic attribution]");
  });

  test("says so when every constraint sits in main", () => {
    const result = constraintBreakdown(analysis(node("main", 4, [node("main.a", 0), node("main.b", 0)])));
    expect(result.summary).toBe(
      "2 non-linear constraints (4 total) at O1; all of them attributed to main itself (O0 attributes more faithfully) [heuristic attribution]",
    );
  });

  test("a zero-constraint circuit with subcomponents says 'no constraints'", () => {
    const result = constraintBreakdown(analysis(node("main", 0, [node("main.a", 0)])));
    expect(result.summary).toBe("0 non-linear constraints (0 total) at O1; no constraints [heuristic attribution]");
  });

  test("rejects a topN below 1 or a negative maxDepth", () => {
    expect(() => constraintBreakdown(analysis(TREE), { topN: 0 })).toThrow(RangeError);
    expect(() => constraintBreakdown(analysis(TREE), { maxDepth: -1 })).toThrow(RangeError);
  });
});

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

describe.skipIf(!hasCircom)("analyzeCircuit", () => {
  test("compiles, attributes and totals a circuit", async () => {
    const source = join(import.meta.dirname, "fixtures", "circom", "nested.circom");
    const result = await analyzeCircuit({ source, optimization: "O0" });
    expect(result.totals).toEqual({
      constraints: 4,
      linear: 3,
      nonLinear: 1,
      wires: 8,
      publicOutputs: 1,
      publicInputs: 1,
      privateInputs: 1,
      labels: 8,
    });
    expect(result).toMatchObject({ source, optimization: "O0", circomVersion: "2.2.3" });
    expect(result.tree.children.map((c) => c.path)).toEqual(["main.m"]);
    expect(constraintBreakdown(result).summary).toBe(
      "1 non-linear constraints (4 total) at O0; largest component: main.m (100% of non-linear) [heuristic attribution]",
    );
  });

  test("analyzes a circuit whose constraints and an input are all optimized away", async () => {
    const source = join(import.meta.dirname, "fixtures", "circom", "zero.circom");
    const result = constraintBreakdown(await analyzeCircuit({ source, optimization: "O1" }));
    expect(result.totals.constraints).toBe(0);
    expect(result.rows.every((r) => r.percent === 0)).toBe(true);
  });
});

describe.skipIf(!hasCircom)("compileReport", () => {
  const FIX = join(import.meta.dirname, "fixtures");

  test("reports totals for a circuit that compiles", async () => {
    const r = await compileReport({ source: join(FIX, "circom", "nested.circom") });
    expect(r).toMatchObject({ success: true, optimization: "O0", circomVersion: "2.2.3", errors: [], warnings: [] });
    expect(r.totals?.constraints).toBe(4);
    expect(r.summary).toBe(
      "compiled at O0: 1 non-linear constraints (4 total), 8 wires, 1 public inputs, 1 public outputs, 1 private inputs; 0 warnings",
    );
  });

  test("reports circom's errors for a circuit that does not compile", async () => {
    const r = await compileReport({ source: join(FIX, "compile", "broken.circom") });
    expect(r).toMatchObject({ success: false, totals: null, circomVersion: null });
    expect(r.errors[0]).toMatchObject({ code: "P1012", line: 6, column: 5 });
    expect(r.summary).toMatch(/^circom failed to compile .*broken\.circom: illegal expression/);
  });

  test("throws when circom is missing", async () => {
    await expect(
      compileReport({ source: join(FIX, "circom", "nested.circom"), env: { CIRCOM_PATH: "/nonexistent/circom" } }),
    ).rejects.toThrow(CircomNotFoundError);
  });
});
