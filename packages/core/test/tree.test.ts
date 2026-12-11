import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  attributeConstraints,
  buildComponentIndex,
  buildTree,
  type ComponentNode,
  InvariantError,
  parseR1cs,
  parseSym,
} from "../src/index.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "circom");

function load(name: string) {
  const r1cs = parseR1cs(readFileSync(join(FIXTURES, `${name}.r1cs`)));
  const index = buildComponentIndex(parseSym(readFileSync(join(FIXTURES, `${name}.sym`), "utf8")));
  return { r1cs, index, owners: attributeConstraints(r1cs, index) };
}

function tree(name: string): ComponentNode {
  const { r1cs, index, owners } = load(name);
  return buildTree(r1cs, index, owners);
}

function allNodes(node: ComponentNode): ComponentNode[] {
  return [node, ...node.children.flatMap(allNodes)];
}

describe("buildTree", () => {
  test("aggregates self and cumulative counts, split by linearity", () => {
    const root = tree("nested.O0");
    expect(root).toMatchObject({
      path: "main",
      depth: 0,
      templateId: 1,
      self: 3,
      selfNonLinear: 0,
      cumulative: 4,
      cumulativeNonLinear: 1,
    });
    expect(root.children).toHaveLength(1);
    expect(root.children[0]).toMatchObject({
      path: "main.m",
      depth: 1,
      templateId: 0,
      self: 1,
      selfNonLinear: 1,
      cumulative: 1,
      cumulativeNonLinear: 1,
      children: [],
    });
  });

  test("keeps components whose constraints were optimized away", () => {
    const root = tree("nested.O1");
    expect(root.children.map((c) => [c.path, c.cumulative])).toEqual([["main.m", 0]]);
  });

  test("self counts add up to the total", () => {
    const { r1cs } = load("arrays.O0");
    const root = tree("arrays.O0");
    expect(root.cumulative).toBe(r1cs.header.nConstraints);
    expect(allNodes(root).reduce((sum, n) => sum + n.self, 0)).toBe(r1cs.header.nConstraints);
  });

  test("orders children by cumulative count, then by path", () => {
    const paths = tree("arrays.O0").children.map((c) => c.path);
    expect(paths.indexOf("main.sq[0]")).toBeLessThan(paths.indexOf("main.sq[1]"));
    const counts = tree("arrays.O0").children.map((c) => c.cumulative);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  test("rejects an owners array that does not cover every constraint", () => {
    const { r1cs, index, owners } = load("nested.O0");
    expect(() => buildTree(r1cs, index, owners.slice(1))).toThrow(InvariantError);
  });
});
