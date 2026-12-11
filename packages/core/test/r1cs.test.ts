import { beforeAll, describe, expect, test } from "vitest";

import { CircomLensError, parseR1cs, type R1cs, R1csFormatError } from "../src/index.js";
import { SPEC_EXAMPLE } from "./fixtures/spec-example.js";
import { BN254_PRIME, buildR1cs, concat, headerBody, labels, lc, r1csFile, section, u32 } from "./helpers/r1cs-builder.js";

function wiresOf(r1cs: R1cs, i: number) {
  return {
    a: Array.from(r1cs.wires(i, "a")),
    b: Array.from(r1cs.wires(i, "b")),
    c: Array.from(r1cs.wires(i, "c")),
  };
}

describe("parseR1cs on the iden3 spec example", () => {
  let r1cs: R1cs;
  beforeAll(() => {
    r1cs = parseR1cs(SPEC_EXAMPLE);
  });

  test("reads every header field", () => {
    expect(r1cs.header).toEqual({
      fieldSize: 32,
      prime: BN254_PRIME,
      nWires: 7,
      nPubOut: 1,
      nPubIn: 2,
      nPrvIn: 3,
      nLabels: 1000,
      nConstraints: 3,
    });
  });

  test("reads the wire ids of every linear combination", () => {
    expect([0, 1, 2].map((i) => wiresOf(r1cs, i))).toEqual([
      { a: [5, 6], b: [0, 2, 3], c: [0, 2] },
      { a: [1, 4, 5], b: [3, 6], c: [] },
      { a: [6], b: [0, 2, 3], c: [6] },
    ]);
  });

  test("reads the wire -> label map", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((w) => r1cs.labelOf(w))).toEqual([0, 3, 10, 11, 12, 15, 324]);
  });
});

// out = 1 * in   (wires: 0 = one, 1 = out, 2 = in)
const DEFAULT_CONSTRAINT = concat(lc([[2, 1n]]), lc([[0, 1n]]), lc([[1, 1n]]));

function validSections(constraints = DEFAULT_CONSTRAINT, labelBytes = labels(0, 1, 2)) {
  return [section(1, headerBody()), section(2, constraints), section(3, labelBytes)];
}

describe("parseR1cs section handling", () => {
  test("accepts sections in any order", () => {
    const [h, c, l] = validSections();
    const r1cs = parseR1cs(r1csFile([l!, c!, h!]));
    expect(r1cs.header.nConstraints).toBe(1);
    expect(wiresOf(r1cs, 0)).toEqual({ a: [2], b: [0], c: [1] });
  });

  test("skips unknown section types such as custom gates", () => {
    const file = r1csFile([...validSections(), section(4, new Uint8Array([1, 2, 3]))]);
    expect(parseR1cs(file).header.nWires).toBe(3);
  });
});

describe("parseR1cs constraint linearity", () => {
  // wires: 0 = one, 1 = out, 2 = x, 3 = y
  const r1cs = buildR1cs(
    [
      [
        [[0, 5n]],
        [
          [2, 1n],
          [3, 1n],
        ],
        [[1, 1n]],
      ], // 5 * (x + y) = out: A is constant-only
      [[[2, 1n]], [], [[1, 1n]]], // B is empty
      [[[2, 1n]], [[3, 1n]], [[1, 1n]]], // x * y = out
      [
        [
          [0, 1n],
          [2, 1n],
        ],
        [
          [0, 1n],
          [3, 1n],
        ],
        [[1, 1n]],
      ], // (1 + x) * (1 + y) = out
    ],
    { nWires: 4, nPubOut: 1, nPrvIn: 2 },
  );
  let parsed: R1cs;
  beforeAll(() => {
    parsed = parseR1cs(r1cs);
  });

  test("a constraint whose A or B holds only the constant wire is linear", () => {
    expect(parsed.isLinear(0)).toBe(true);
  });

  test("a constraint with an empty A or B is linear", () => {
    expect(parsed.isLinear(1)).toBe(true);
  });

  test("a constraint with signals in both A and B is non-linear", () => {
    expect(parsed.isLinear(2)).toBe(false);
    expect(parsed.isLinear(3)).toBe(false);
  });
});

describe("parseR1cs rejects malformed input", () => {
  const [h, c, l] = validSections();
  const cases: Array<[string, Uint8Array, RegExp]> = [
    ["bad magic", r1csFile(validSections(), { magic: "r1cx" }), /magic/],
    ["unsupported version", r1csFile(validSections(), { version: 2 }), /version 2/],
    ["missing constraints section", r1csFile([h!, l!]), /missing required section type 2/],
    ["duplicate section", r1csFile([h!, c!, l!, l!]), /duplicate section type 3/],
    ["file shorter than a section's size", r1csFile(validSections()).subarray(0, 60), /unexpected end/],
    ["trailing bytes", concat(r1csFile(validSections()), new Uint8Array([0])), /trailing/],
    [
      "section size larger than its content",
      r1csFile([h!, section(2, concat(DEFAULT_CONSTRAINT, u32(0)), DEFAULT_CONSTRAINT.length + 4), l!]),
      /constraints section has 4 unread bytes/,
    ],
    ["wire id out of range", r1csFile(validSections(concat(lc([[7, 1n]]), lc([[0, 1n]]), lc([[1, 1n]])))), /wire id 7 out of range/],
    ["wire 0 not mapped to label 0", r1csFile(validSections(DEFAULT_CONSTRAINT, labels(5, 1, 2))), /wire 0/],
    [
      "more inputs and outputs than wires",
      r1csFile([section(1, headerBody({ nWires: 3, nPubOut: 2, nPubIn: 1, nPrvIn: 0 })), c!, l!]),
      /exceed number of wires/,
    ],
    ["field size not a multiple of 8", r1csFile([section(1, headerBody({ fieldSize: 0 })), c!, l!]), /field size 0/],
  ];

  test.each(cases)("%s", (_name, bytes, message) => {
    expect(() => parseR1cs(bytes)).toThrow(message);
  });

  test("accepts private inputs without wires (eliminated by circom's optimizer)", () => {
    const file = r1csFile([section(1, headerBody({ nWires: 3, nPubOut: 1, nPrvIn: 2 })), c!, l!]);
    expect(parseR1cs(file).header.nPrvIn).toBe(2);
  });

  test("errors are typed so adapters can map them", () => {
    try {
      parseR1cs(new Uint8Array([1, 2, 3]));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(R1csFormatError);
      expect(err).toBeInstanceOf(CircomLensError);
    }
  });
});
