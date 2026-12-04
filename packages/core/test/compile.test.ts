import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  CircomNotFoundError,
  CompileError,
  SourceFileError,
  compileCircuit,
  parseR1cs,
} from "../src/index.js";

const FIXTURES = join(import.meta.dirname, "fixtures");
const NESTED = join(FIXTURES, "circom", "nested.circom");
const COMPILE = join(FIXTURES, "compile");

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

describe.skipIf(!hasCircom)("compileCircuit", () => {
  test("compiles to r1cs and sym at the requested optimization level", async () => {
    const out = await compileCircuit({ source: NESTED, optimization: "O0" });
    expect(parseR1cs(out.r1cs).header.nWires).toBe(8);
    expect(out.sym.startsWith("1,1,1,main.out")).toBe(true);
    expect(out).toMatchObject({ circomVersion: "2.2.3", optimization: "O0", warnings: [] });
  });

  test("defaults to O1", async () => {
    const out = await compileCircuit({ source: NESTED });
    expect(out.optimization).toBe("O1");
    expect(parseR1cs(out.r1cs).header.nWires).toBe(6);
  });

  test("explains how to install circom when the binary is missing", async () => {
    const run = compileCircuit({ source: NESTED, env: { CIRCOM_PATH: "/nonexistent/circom" } });
    await expect(run).rejects.toThrow(CircomNotFoundError);
    await expect(run).rejects.toThrow(/https:\/\/docs\.circom\.io\/getting-started\/installation\//);
    await expect(run).rejects.toThrow(/CIRCOM_PATH/);
  });

  test("rejects a missing source file", async () => {
    await expect(compileCircuit({ source: join(COMPILE, "nope.circom") })).rejects.toThrow(SourceFileError);
  });

  test("reports compiler errors as diagnostics", async () => {
    const err = await compileCircuit({ source: join(COMPILE, "broken.circom") }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CompileError);
    const diagnostics = (err as CompileError).diagnostics;
    expect(diagnostics[0]).toMatchObject({ severity: "error", line: 6 });
    expect(diagnostics[0]?.file).toMatch(/broken\.circom$/);
  });

  test("resolves includes only from the given include directories", async () => {
    const source = join(COMPILE, "uses-lib.circom");
    await expect(compileCircuit({ source })).rejects.toThrow(CompileError);
    const out = await compileCircuit({ source, includeDirs: [join(COMPILE, "lib")] });
    expect(parseR1cs(out.r1cs).header.nConstraints).toBe(1);
  });

  describe("paths with spaces and non-ASCII characters", () => {
    let dir: string;
    beforeAll(async () => {
      dir = join(await mkdtemp(join(tmpdir(), "circom-lens-")), "my İ dir");
      await mkdir(dir);
      await copyFile(NESTED, join(dir, "nested.circom"));
    });
    afterAll(() => rm(join(dir, ".."), { recursive: true, force: true }));

    test("compile", async () => {
      const out = await compileCircuit({ source: join(dir, "nested.circom"), optimization: "O0" });
      expect(parseR1cs(out.r1cs).header.nWires).toBe(8);
    });
  });
});
