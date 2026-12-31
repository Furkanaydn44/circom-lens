import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CircomLensError,
  CircomNotFoundError,
  CircomVersionError,
  CompileError,
  compileCircuit,
  parseR1cs,
  SourceFileError,
} from "../src/index.js";
import { writeSlowCircom } from "./helpers/slow-circom.js";

const FIXTURES = join(import.meta.dirname, "fixtures");
const NESTED = join(FIXTURES, "circom", "nested.circom");
const COMPILE = join(FIXTURES, "compile");

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

describe("compile timeout", () => {
  test("stops circom after timeoutMs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "circom-lens-slow-"));
    try {
      const fake = await writeSlowCircom(dir);
      const started = Date.now();
      const err = await compileCircuit({ source: NESTED, env: { CIRCOM_PATH: fake }, timeoutMs: 300 }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(CompileError);
      expect((err as Error).message).toMatch(/did not finish within 300 ms/);
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects a non-positive timeoutMs", async () => {
    await expect(compileCircuit({ source: NESTED, timeoutMs: 0 })).rejects.toThrow(RangeError);
  });
});

describe.skipIf(!hasCircom)("compileCircuit", () => {
  test("compiles to r1cs and sym at the requested optimization level", async () => {
    const out = await compileCircuit({ source: NESTED, optimization: "O0" });
    expect(parseR1cs(out.r1cs).header.nWires).toBe(8);
    expect(out.sym.startsWith("1,1,1,main.out")).toBe(true);
    expect(out).toMatchObject({ circomVersion: "2.2.3", optimization: "O0", warnings: [] });
  });

  test("defaults to O0", async () => {
    const out = await compileCircuit({ source: NESTED });
    expect(out.optimization).toBe("O0");
    expect(parseR1cs(out.r1cs).header.nWires).toBe(8);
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

// Unexpected I/O failures must surface as CircomLensError (message only in the CLI), never raw Node errors.
describe("compileCircuit I/O failures", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "circom-lens-fake-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  /** A stand-in circom that reports version 2.2.3 and runs `body` for a compile. */
  async function fakeCircom(name: string, body: string): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "circom compiler 2.2.3"; exit 0; fi\n${body}\n`);
    await chmod(path, 0o755);
    return path;
  }

  test("circom exiting 0 without writing outputs", async () => {
    const bin = await fakeCircom("silent", "exit 0");
    const run = compileCircuit({ source: NESTED, env: { CIRCOM_PATH: bin } });
    await expect(run).rejects.toThrow(CircomLensError);
    await expect(run).rejects.toThrow(/did not write/);
  });

  test("wrong CIRCOM_PATH includes install hint", async () => {
    // Not fakeCircom: that helper answers --version, and this binary must not.
    const bin = join(dir, "not-circom");
    await writeFile(bin, "#!/bin/sh\nexit 1\n");
    await chmod(bin, 0o755);
    const run = compileCircuit({ source: NESTED, env: { CIRCOM_PATH: bin } });
    await expect(run).rejects.toThrow(CircomVersionError);
    await expect(run).rejects.toThrow(/docs\.circom\.io\/getting-started\/installation/);
    await expect(run).rejects.toThrow(/CIRCOM_PATH/);
  });

  test("circom flooding its output", async () => {
    const bin = await fakeCircom("noisy", "head -c 70000000 /dev/zero; exit 0");
    const run = compileCircuit({ source: NESTED, env: { CIRCOM_PATH: bin } });
    await expect(run).rejects.toThrow(CircomLensError);
    await expect(run).rejects.toThrow(/output/);
  });

  test("an unusable temp directory", async () => {
    const bin = await fakeCircom("ok", "exit 0");
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = join(dir, "missing", "deeper");
    try {
      const run = compileCircuit({ source: NESTED, env: { CIRCOM_PATH: bin } });
      await expect(run).rejects.toThrow(CircomLensError);
      await expect(run).rejects.toThrow(/temporary directory/);
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  });
});
