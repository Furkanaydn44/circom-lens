import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { SymFormatError, checkSymMatchesR1cs, parseR1cs, parseSym } from "../src/index.js";
import { buildR1cs } from "./helpers/r1cs-builder.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "circom");
const readSym = (name: string) => readFileSync(join(FIXTURES, `${name}.sym`), "utf8");

describe("parseSym", () => {
  test("parses circom output", () => {
    const entries = parseSym(readSym("nested.O0"));
    expect(entries).toHaveLength(7);
    expect(entries[0]).toEqual({ labelId: 1, wireId: 1, componentId: 1, name: "main.out" });
  });

  test("maps wire id -1 (eliminated by the optimizer) to null", () => {
    const entry = parseSym(readSym("nested.O1")).find((e) => e.name === "main.m.a");
    expect(entry?.wireId).toBeNull();
  });

  test("handles CRLF line endings and blank lines", () => {
    const entries = parseSym("1,1,0,main.c\r\n\r\n2,2,0,main.a\r\n");
    expect(entries.map((e) => e.name)).toEqual(["main.c", "main.a"]);
  });

  test("keeps commas inside the name", () => {
    expect(parseSym("1,1,0,main.a,b")[0]?.name).toBe("main.a,b");
  });

  const bad: Array<[string, string]> = [
    ["three fields", "1,1,0"],
    ["a non-integer id", "1,x,0,main.a"],
    ["a duplicate label id", "1,1,0,main.c"],
    ["a wire id below -1", "2,-2,0,main.a"],
    ["a negative label id", "-2,2,0,main.a"],
    ["a negative component id", "2,2,-1,main.a"],
    ["an empty name", "2,2,0, "],
  ];

  test.each(bad)("rejects %s with its line number", (_name, line) => {
    const text = `1,1,0,main.c\n${line}\n`;
    expect(() => parseSym(text)).toThrow(SymFormatError);
    expect(() => parseSym(text)).toThrow(/line 2/);
  });
});

describe("checkSymMatchesR1cs", () => {
  const fixtures = readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".r1cs"))
    .map((f) => f.slice(0, -".r1cs".length));

  test("covers O0, O1 and O2 fixtures", () => {
    for (const opt of ["O0", "O1", "O2"]) expect(fixtures).toContain(`nested.${opt}`);
  });

  test.each(fixtures)("accepts %s", (name) => {
    const r1cs = parseR1cs(readFileSync(join(FIXTURES, `${name}.r1cs`)));
    expect(() => checkSymMatchesR1cs(r1cs, parseSym(readSym(name)))).not.toThrow();
  });

  // wires: 0 = one, 1 = out, 2 = a, 3 = b; label i on wire i; 10 labels in total
  const r1cs = parseR1cs(
    buildR1cs([[[[2, 1n]], [[3, 1n]], [[1, 1n]]]], { nWires: 4, nPubOut: 1, nPrvIn: 2, nLabels: 10 }),
  );
  const VALID = "1,1,0,main.out\n2,2,0,main.a\n3,3,0,main.b\n";

  test("accepts a matching .sym", () => {
    expect(() => checkSymMatchesR1cs(r1cs, parseSym(VALID))).not.toThrow();
  });

  const mismatches: Array<[string, string, RegExp]> = [
    ["a label beyond nLabels", `${VALID}10,-1,0,main.x\n`, /label 10 >= nLabels/],
    ["a wire beyond nWires", `${VALID}4,7,0,main.x\n`, /wire 7 >= nWires/],
    ["a label that disagrees with the r1cs", "1,2,0,main.a\n2,1,0,main.out\n3,3,0,main.b\n", /wire 2 has label 2 in r1cs, 1 in .sym/],
    ["an unnamed wire", "1,1,0,main.out\n2,2,0,main.a\n", /without a name: 3/],
  ];

  test.each(mismatches)("rejects %s", (_name, text, message) => {
    expect(() => checkSymMatchesR1cs(r1cs, parseSym(text))).toThrow(SymFormatError);
    expect(() => checkSymMatchesR1cs(r1cs, parseSym(text))).toThrow(message);
  });
});
