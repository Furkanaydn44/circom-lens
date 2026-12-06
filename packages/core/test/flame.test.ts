import { describe, expect, test } from "vitest";

import { renderFlamegraph, type Analysis, type ComponentNode } from "../src/index.js";

/** A node with cumulative total `total` and cumulative non-linear `nl`. */
function node(path: string, total: number, nl: number, children: ComponentNode[] = [], templateId: number | null = null) {
  const n: ComponentNode = {
    path,
    depth: path.split(".").length - 1,
    templateId,
    self: total - children.reduce((s, c) => s + c.cumulative, 0),
    selfNonLinear: nl - children.reduce((s, c) => s + c.cumulativeNonLinear, 0),
    cumulative: total,
    cumulativeNonLinear: nl,
    children,
  };
  return n;
}

function analysis(tree: ComponentNode, names: Record<number, string> = {}): Analysis {
  return {
    source: "/x/c.circom",
    optimization: "O0",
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
    templateNames: new Map(Object.entries(names).map(([id, n]) => [Number(id), n])),
    templateNameIssues: [],
  };
}

/** The `<rect …>` tag for a path, as a string. */
function rectOf(html: string, path: string): string {
  const tag = html.split("<rect").find((t) => t.startsWith(` data-path="${path}"`));
  if (tag === undefined) throw new Error(`no rect for ${path}`);
  return tag.slice(0, tag.indexOf(">"));
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const widthOf = (html: string, path: string) => Number(attr(rectOf(html, path), "width"));

describe("renderFlamegraph", () => {
  test("draws main full width and children in proportion to non-linear", () => {
    const tree = node("main", 20, 10, [node("main.b", 3, 3), node("main.a", 12, 5), node("main.c", 5, 2)]);
    const html = renderFlamegraph(analysis(tree));
    expect(widthOf(html, "main")).toBeCloseTo(1200, 2);
    expect(widthOf(html, "main.a")).toBeCloseTo(600, 2);
    expect(widthOf(html, "main.b")).toBeCloseTo(360, 2);
    expect(widthOf(html, "main.c")).toBeCloseTo(240, 2);
    // Largest first, left to right.
    expect(Number(attr(rectOf(html, "main.a"), "x"))).toBeCloseTo(0, 2);
    expect(Number(attr(rectOf(html, "main.b"), "x"))).toBeCloseTo(600, 2);
    expect(html).toContain("metric: non-linear");
  });

  test("falls back to total when nothing is non-linear", () => {
    const tree = node("main", 4, 0, [node("main.a", 3, 0), node("main.b", 1, 0)]);
    const html = renderFlamegraph(analysis(tree));
    expect(widthOf(html, "main.a")).toBeCloseTo(900, 2);
    expect(html).toContain("metric: total");
  });

  test("the title carries the counts", () => {
    const tree = node("main", 20, 10, [node("main.a", 12, 5, [], 3)]);
    const html = renderFlamegraph(analysis(tree, { 3: "Mul" }));
    expect(html).toContain("<title>main.a (Mul)\nnon-linear: 5 (50%)\ntotal: 12\nself: 12</title>");
  });

  test("escapes names", () => {
    const tree = node("main", 2, 2, [node('main.<script>&"x"', 1, 1, [], 0)]);
    const html = renderFlamegraph(analysis(tree, { 0: "<b>'T'" }));
    expect(html).toContain("&lt;script&gt;&amp;&quot;x&quot;");
    expect(html).toContain("&lt;b&gt;&#39;T&#39;");
    expect(html).not.toMatch(/<script|<b>/);
  });

  test("is self-contained", () => {
    const tree = node("main", 2, 2, [node("main.a", 1, 1)]);
    const html = renderFlamegraph(analysis(tree));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<h1>c.circom</h1>");
    expect(html).not.toMatch(/<script|\b(?:src|href)\s*=|url\(|@import/);
  });

  test("skips tiny nodes and caps rects, and says so", () => {
    const tiny = Array.from({ length: 20_000 }, (_, i) => node(`main.t[${i}]`, 1, 1));
    const tree = node("main", 1_000_000, 1_000_000, [node("main.big", 980_000, 980_000), ...tiny]);
    const html = renderFlamegraph(analysis(tree));
    expect(html.split("<rect").length - 1).toBeLessThanOrEqual(10_000);
    expect(html).toMatch(/20000 components too small or beyond the 10000 limit are not drawn/);
  });

  test("maxRects stops drawing in breadth-first order, and hidden descendants count", () => {
    const tree = node("main", 4, 4, [node("main.a", 2, 2, [node("main.a.x", 2, 2)]), node("main.b", 2, 2)]);
    const html = renderFlamegraph(analysis(tree), { maxRects: 2 });
    expect(html).toContain('data-path="main"');
    expect(html).toContain('data-path="main.a"');
    expect(html).not.toContain('data-path="main.b"');
    expect(html).toMatch(/2 components too small or beyond the 2 limit are not drawn/);
  });

  test("same template, same color", () => {
    const tree = node("main", 3, 3, [node("main.a", 1, 1, [], 4), node("main.b", 1, 1, [], 4), node("main.c", 1, 1, [], 5)]);
    const html = renderFlamegraph(analysis(tree, { 4: "Mul", 5: "Add" }));
    const fill = (p: string) => attr(rectOf(html, p), "fill");
    expect(fill("main.a")).toBe(fill("main.b"));
    expect(fill("main.a")).not.toBe(fill("main.c"));
  });

  test("labels wide rects and truncates long labels", () => {
    const tree = node("main", 100, 100, [node("main.averyveryverylongcomponentname", 4, 4), node("main.w", 96, 96)]);
    const html = renderFlamegraph(analysis(tree), { width: 1000 });
    // main.averyvery… is 40 px wide: room for (40 - 6) / 7 = 4 characters.
    expect(html).toContain(">ave…</text>");
    expect(html).toContain(">w</text>");
  });

  test("rejects bad options", () => {
    const a = analysis(node("main", 1, 1));
    expect(() => renderFlamegraph(a, { width: 0 })).toThrow(RangeError);
    expect(() => renderFlamegraph(a, { maxRects: 0 })).toThrow(RangeError);
  });
});
