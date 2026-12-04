import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { parseCircomDiagnostics } from "../src/index.js";

// Real circom 2.2.3 output, captured without a TTY (circom still emits ANSI colors).
const sample = (name: string) =>
  readFileSync(join(import.meta.dirname, "fixtures", "compile", "stderr", `${name}.txt`), "utf8");

describe("parseCircomDiagnostics", () => {
  test("reads an error with its source location and strips colors", () => {
    expect(parseCircomDiagnostics(sample("broken"))).toEqual([
      { severity: "error", code: "P1012", message: "illegal expression", file: "broken.circom", line: 6, column: 5 },
    ]);
  });

  test("appends circom's hint to an error that has no location", () => {
    expect(parseCircomDiagnostics(sample("uses-lib"))).toEqual([
      {
        severity: "error",
        code: "P1014",
        message:
          "The file lib.circom to be included has not been found; Consider using compilation option -l to indicate include paths",
        file: null,
        line: null,
        column: null,
      },
    ]);
  });

  test("reads warnings", () => {
    expect(parseCircomDiagnostics(sample("unused-inspect"))).toEqual([
      {
        severity: "warning",
        code: "CA01",
        message: 'In template "Unused()": Local signal unused does not appear in any constraint',
        file: null,
        line: null,
        column: null,
      },
    ]);
  });

  test("returns nothing for output without diagnostics", () => {
    expect(parseCircomDiagnostics("non-linear constraints: 1\nEverything went okay\n")).toEqual([]);
  });
});
