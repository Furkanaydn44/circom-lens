import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  attributeConstraints,
  buildComponentIndex,
  parseR1cs,
  parseSym,
  splitPath,
} from "../src/index.js";
import { buildR1cs } from "./helpers/r1cs-builder.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "circom");

function load(name: string) {
  const r1cs = parseR1cs(readFileSync(join(FIXTURES, `${name}.r1cs`)));
  const index = buildComponentIndex(parseSym(readFileSync(join(FIXTURES, `${name}.sym`), "utf8")));
  return { r1cs, index };
}

function instancesOf(name: string): Record<string, number> {
  const { index } = load(name);
  return Object.fromEntries([...index.instances].map(([path, info]) => [path, info.templateId]));
}

describe("splitPath", () => {
  test("splits on dots and keeps array indices in their segment", () => {
    expect(splitPath("main.sq[0].m.c")).toEqual(["main", "sq[0]", "m", "c"]);
  });
});

describe("buildComponentIndex", () => {
  test("derives one instance per component, folding bus fields into their owner", () => {
    expect(instancesOf("arrays.O0")).toEqual({
      main: 3,
      "main.ob": 2,
      "main.sq[0]": 1,
      "main.sq[0].m": 0,
      "main.sq[1]": 1,
      "main.sq[1].m": 0,
    });
  });

  test("gives instances of the same template and parameters the same template id", () => {
    const instances = instancesOf("params.O0");
    expect(instances["main.b2"]).toBe(0);
    expect(instances["main.w.inner"]).toBe(0);
    expect(instances["main.b3"]).toBe(1);
  });

  test("maps each named wire to its owning instance", () => {
    const { index } = load("arrays.O0");
    expect(index.ownerOfWire(0)).toBeUndefined(); // constant one
    expect(index.ownerOfWire(4)).toBe("main"); // main.pt.x, a bus field of main
    expect(index.ownerOfWire(8)).toBe("main.ob"); // main.ob.p.x
    expect(index.ownerOfWire(12)).toBe("main.sq[0].m"); // main.sq[0].m.c
    expect(index.ownerOfWire(99)).toBeUndefined();
  });
});

describe("buildComponentIndex with bus-only components", () => {
  test("keeps a real subcomponent of a main that has only bus signals", () => {
    expect(instancesOf("busmain.O0")).toEqual({ main: 1, "main.s": 0 });
  });

  test("keeps a real subcomponent of a bus-only template", () => {
    expect(instancesOf("busonly.O0")).toEqual({ main: 2, "main.ad": 1, "main.ad.s": 0 });
  });

  test("attributes the subcomponent's multiplication to it", () => {
    const { r1cs, index } = load("busonly.O0");
    expect(attributeConstraints(r1cs, index).filter((o) => o === "main.ad.s")).toHaveLength(1);
  });
});

describe("attributeConstraints", () => {
  test("attributes a constraint to the deepest component owning all its wires", () => {
    // Three linking/linear constraints live in main (they wire main's signals to m's),
    // the multiplication lives in main.m.
    const { r1cs, index } = load("nested.O0");
    expect(attributeConstraints(r1cs, index)).toEqual(["main", "main", "main", "main.m"]);
  });

  test("at O1 the optimizer moves main.m's multiplication into main", () => {
    const { r1cs, index } = load("nested.O1");
    expect(attributeConstraints(r1cs, index)).toEqual(["main", "main"]);
  });

  test("attributes a constraint that touches only the constant wire to main", () => {
    const r1cs = parseR1cs(buildR1cs([[[[0, 1n]], [[0, 1n]], [[0, 1n]]]], { nWires: 2, nPubOut: 1 }));
    const index = buildComponentIndex(parseSym("1,1,0,main.out\n"));
    expect(attributeConstraints(r1cs, index)).toEqual(["main"]);
  });
});
