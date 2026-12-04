import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import {
  CircomLensError,
  CompileError,
  compareCircuits,
  diffAnalyses,
  type Analysis,
  type ComponentNode,
  type Optimization,
} from "../src/index.js";

const exec = promisify(execFile);
const FIXTURES = join(import.meta.dirname, "fixtures", "circom");

/** A node whose non-linear count is `nl` (cumulative) and whose total is `total` (cumulative). */
function node(path: string, total: number, nl: number, children: ComponentNode[] = [], templateId: number | null = null) {
  const childTotal = children.reduce((s, c) => s + c.cumulative, 0);
  const childNl = children.reduce((s, c) => s + c.cumulativeNonLinear, 0);
  const n: ComponentNode = {
    path,
    depth: path.split(".").length - 1,
    templateId,
    self: total - childTotal,
    selfNonLinear: nl - childNl,
    cumulative: total,
    cumulativeNonLinear: nl,
    children,
  };
  return n;
}

function analysis(tree: ComponentNode, opts: { optimization?: Optimization; names?: Record<number, string> } = {}): Analysis {
  return {
    source: "/x/c.circom",
    optimization: opts.optimization ?? "O0",
    circomVersion: "2.2.3",
    totals: {
      constraints: tree.cumulative,
      linear: tree.cumulative - tree.cumulativeNonLinear,
      nonLinear: tree.cumulativeNonLinear,
      wires: 1,
      publicOutputs: 0,
      publicInputs: 0,
      privateInputs: 0,
      labels: 1,
    },
    tree,
    warnings: [],
    templateNames: new Map(Object.entries(opts.names ?? {}).map(([id, n]) => [Number(id), n])),
    templateNameIssues: [],
  };
}

const BEFORE = analysis(node("main", 400, 120, [node("main.hasher", 300, 100), node("main.check", 50, 10)]));
const AFTER = analysis(node("main", 350, 98, [node("main.hasher", 260, 80), node("main.check", 50, 10)]));

describe("diffAnalyses", () => {
  test("reports the exact total delta and percents", () => {
    const d = diffAnalyses(BEFORE, AFTER);
    expect(d.totalDelta).toEqual({ constraints: -50, nonLinear: -22, constraintsPercent: -12.5, nonLinearPercent: -18.3 });
    expect(d).toMatchObject({ attribution: "heuristic", optimization: "O0", groupBy: "instance" });
    expect(d.before).toEqual({ source: "/x/c.circom", totals: BEFORE.totals });
    expect(d.summary).toBe(
      "non-linear 120 → 98 (−22, −18.3%); total 400 → 350 (−50, −12.5%) at O0; " +
        "biggest change: main.hasher (−20 non-linear) [heuristic attribution]",
    );
  });

  test("omits unchanged components", () => {
    const keys = diffAnalyses(BEFORE, AFTER).rows.map((r) => r.key);
    expect(keys).toEqual(["main", "main.hasher"]);
  });

  test("a moved component shows as removed plus added and totals stay exact", () => {
    const before = analysis(node("main", 10, 6, [node("main.a", 6, 5, [node("main.a.h", 5, 5)])]));
    const after = analysis(node("main", 10, 6, [node("main.a", 1, 0), node("main.b", 5, 5, [node("main.b.h", 5, 5)])]));
    const d = diffAnalyses(before, after);
    expect(d.totalDelta).toMatchObject({ constraints: 0, nonLinear: 0 });
    const byKey = Object.fromEntries(d.rows.map((r) => [r.key, r]));
    expect(byKey["main.a.h"]).toMatchObject({ status: "removed", after: null, deltaNonLinear: -5, delta: -5 });
    expect(byKey["main.b.h"]).toMatchObject({ status: "added", before: null, deltaNonLinear: 5, delta: 5 });
    expect(byKey["main.b"]).toMatchObject({ status: "added", depth: 1 });
    expect(byKey["main.a"]).toMatchObject({
      status: "changed",
      before: { instances: 1, self: 1, cumulative: 6, nonLinear: 5 },
      after: { instances: 1, self: 1, cumulative: 1, nonLinear: 0 },
    });
    expect(byKey["main"]).toBeUndefined();
  });

  test("anonymous components that only moved in the source text are matched", () => {
    // An edit above the components shifts circom's <Template>_<line>_<offset> names.
    const before = analysis(
      node("main", 9, 5, [
        node("main.Mul_9_254", 1, 1),
        node("main.Mul_12_300", 2, 2, [node("main.Mul_12_300.Sq_3_40", 1, 1)]),
        node("main.Add_14_330[0]", 3, 1),
        node("main.Add_14_330[1]", 3, 1),
      ]),
    );
    const after = analysis(
      node("main", 9, 5, [
        node("main.Mul_10_276", 1, 1),
        node("main.Mul_13_322", 2, 2, [node("main.Mul_13_322.Sq_4_61", 1, 1)]),
        node("main.Add_15_352[0]", 3, 1),
        node("main.Add_15_352[1]", 3, 1),
      ]),
    );
    const d = diffAnalyses(before, after);
    expect(d.rows).toEqual([]);
    expect(d.summary).toBe("no constraint changes (5 non-linear, 9 total) at O0 [heuristic attribution]");
  });

  test("a changed anonymous component is reported under its current path", () => {
    const before = analysis(node("main", 3, 1, [node("main.Mul_9_254", 1, 1)]));
    const after = analysis(node("main", 4, 2, [node("main.Mul_10_276", 2, 2)]));
    const d = diffAnalyses(before, after);
    expect(d.rows.find((r) => r.key === "main.Mul_10_276")).toMatchObject({ status: "changed", deltaNonLinear: 1 });
  });

  test("ranks by non-linear delta before total delta", () => {
    const before = analysis(node("main", 100, 10, [node("main.a", 50, 5), node("main.b", 20, 5)]));
    const after = analysis(node("main", 130, 12, [node("main.a", 80, 5), node("main.b", 20, 7)]));
    expect(diffAnalyses(before, after).rows.map((r) => r.key)).toEqual(["main", "main.b", "main.a"]);
  });

  test("truncates to topN and maxDepth and reports omittedRows", () => {
    const before = analysis(node("main", 4, 4, [node("main.a", 3, 3, [node("main.a.b", 2, 2)])]));
    const after = analysis(node("main", 7, 7, [node("main.a", 6, 6, [node("main.a.b", 5, 5)])]));
    const deep = diffAnalyses(before, after, { maxDepth: 1 });
    expect(deep.rows.map((r) => r.key)).toEqual(["main", "main.a"]);
    expect(deep).toMatchObject({ truncated: true, omittedRows: 1 });
    const top = diffAnalyses(before, after, { topN: 1 });
    expect(top.rows.map((r) => r.key)).toEqual(["main"]);
    expect(top).toMatchObject({ truncated: true, omittedRows: 2 });
  });

  test("template mode matches by name and reports instance counts", () => {
    // Ids differ between the two compiles; names are what match.
    const before = analysis(node("main", 10, 4, [node("main.p", 4, 2, [], 1), node("main.q", 4, 2, [], 1)], 9), {
      names: { 9: "Top", 1: "Poseidon" },
    });
    const after = analysis(
      node("main", 16, 6, [node("main.p", 4, 2, [], 3), node("main.q", 4, 2, [], 3), node("main.r", 4, 2, [], 3)], 7),
      { names: { 7: "Top", 3: "Poseidon" } },
    );
    const d = diffAnalyses(before, after, { groupBy: "template" });
    expect(d.groupBy).toBe("template");
    const poseidon = d.rows.find((r) => r.key === "Poseidon")!;
    expect(poseidon).toMatchObject({
      depth: null,
      status: "changed",
      before: { instances: 2, cumulative: 8, nonLinear: 4 },
      after: { instances: 3, cumulative: 12, nonLinear: 6 },
      deltaNonLinear: 2,
      delta: 4,
    });
    expect(d.summary).toContain("biggest change: Poseidon (+2 non-linear)");
  });

  test("template mode carries both sides' name issues, deduplicated; instance mode carries none", () => {
    const before = { ...BEFORE, templateNameIssues: ["a", "b"] };
    const after = { ...AFTER, templateNameIssues: ["b", "c"] };
    expect(diffAnalyses(before, after, { groupBy: "template" }).templateNameIssues).toEqual(["a", "b", "c"]);
    expect(diffAnalyses(before, after).templateNameIssues).toEqual([]);
  });

  test("rejects analyses at different optimization levels", () => {
    const o1 = analysis(AFTER.tree, { optimization: "O1" });
    expect(() => diffAnalyses(BEFORE, o1)).toThrow(CircomLensError);
    expect(() => diffAnalyses(BEFORE, o1)).toThrow(
      "cannot diff an O0 analysis against an O1 analysis; compile both at the same level",
    );
  });

  test("percent is null when the before side is 0", () => {
    const d = diffAnalyses(analysis(node("main", 0, 0)), analysis(node("main", 3, 1)));
    expect(d.totalDelta).toEqual({ constraints: 3, nonLinear: 1, constraintsPercent: null, nonLinearPercent: null });
    expect(d.summary).toBe("non-linear 0 → 1 (+1); total 0 → 3 (+3) at O0; biggest change: main (+1 non-linear) [heuristic attribution]");
  });

  test("summary for identical analyses says no constraint changes", () => {
    const d = diffAnalyses(BEFORE, BEFORE);
    expect(d.rows).toEqual([]);
    expect(d.summary).toBe("no constraint changes (120 non-linear, 400 total) at O0 [heuristic attribution]");
  });

  test("rejects a topN below 1 or a negative maxDepth", () => {
    expect(() => diffAnalyses(BEFORE, AFTER, { topN: 0 })).toThrow(RangeError);
    expect(() => diffAnalyses(BEFORE, AFTER, { maxDepth: -1 })).toThrow(RangeError);
  });
});

const hasCircomAndGit = await Promise.all([exec("circom", ["--version"]), exec("git", ["--version"])]).then(
  () => true,
  () => false,
);

describe.skipIf(!hasCircomAndGit)("compareCircuits", () => {
  test("diffs two circuit files", async () => {
    const d = await compareCircuits({
      before: join(FIXTURES, "multiplier.circom"),
      after: join(FIXTURES, "nested.circom"),
    });
    expect(d.optimization).toBe("O0");
    expect(d.totalDelta.constraints).toBe(d.after.totals.constraints - d.before.totals.constraints);
    expect(d.totalDelta.constraints).not.toBe(0);
    expect(d.before.source).toBe(join(FIXTURES, "multiplier.circom"));
  });

  test("diffs the working copy against a git ref", async () => {
    const root = await mkdtemp(join(tmpdir(), "circom-lens-cmp-"));
    try {
      const git = (...args: string[]) =>
        exec("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
      await git("init", "-q");
      const file = join(root, "c.circom");
      await copyFile(join(FIXTURES, "multiplier.circom"), file);
      await git("add", "-A");
      await git("commit", "-q", "-m", "init");
      // Add one constraint to the working copy.
      const src = await readFile(file, "utf8");
      await writeFile(file, src.replace(/(\n}\s*\n\s*component main)/, "\n    signal extra;\n    extra <== a * a;$1"));

      const d = await compareCircuits({ after: file, gitRef: "HEAD" });
      expect(d.totalDelta.constraints).toBeGreaterThan(0);
      expect(d.before.source).toBe("c.circom@HEAD");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a compile error on the ref side names the ref, not a deleted temp path", async () => {
    const root = await mkdtemp(join(tmpdir(), "circom-lens-cmp-"));
    try {
      const git = (...args: string[]) =>
        exec("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
      await git("init", "-q");
      const file = join(root, "c.circom");
      await writeFile(file, "pragma circom 2.0.0;\ntemplate T() { signal input a; a === ; }\ncomponent main = T();\n");
      await git("add", "-A");
      await git("commit", "-q", "-m", "broken");
      await copyFile(join(FIXTURES, "multiplier.circom"), file);

      const err = await compareCircuits({ after: file, gitRef: "HEAD" }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(CompileError);
      const compileError = err as CompileError;
      expect(compileError.message).toContain("HEAD:c.circom");
      expect(compileError.message).not.toContain("circom-lens-ref-");
      expect(compileError.diagnostics.every((d) => d.file === null || !d.file.includes("circom-lens-ref-"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
