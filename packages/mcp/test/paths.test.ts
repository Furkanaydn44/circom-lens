import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { ConfigError, readConfig, type ServerConfig } from "../src/config.js";
import { PathError, guardCircuit, resolveInRoot } from "../src/paths.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

async function tempDir(): Promise<string> {
  const d = await realpath(await mkdtemp(join(tmpdir(), "circom-lens-mcp-")));
  dirs.push(d);
  return d;
}

/** A root dir with `inside.circom`, plus a sibling dir outside it with `outside.circom`. */
async function layout() {
  const base = await tempDir();
  const root = join(base, "root");
  const outside = join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(root, "inside.circom"), "template T() { signal input a; }\ncomponent main = T();\n");
  await writeFile(join(outside, "outside.circom"), "template O() { signal input a; }\n");
  return { root, outside };
}

const config = (root: string): ServerConfig => ({ root, timeoutMs: 120_000, env: {} });

describe("resolveInRoot", () => {
  test("resolves a relative path inside the root", async () => {
    const { root } = await layout();
    expect(await resolveInRoot(root, "inside.circom", "path")).toBe(join(root, "inside.circom"));
  });

  test("rejects ../ escapes, absolute paths and symlinks that leave the root", async () => {
    const { root, outside } = await layout();
    await symlink(join(outside, "outside.circom"), join(root, "link.circom"));
    for (const p of ["../outside/outside.circom", join(outside, "outside.circom"), "link.circom"]) {
      await expect(resolveInRoot(root, p, "path")).rejects.toThrow(/is outside the allowed root/);
    }
    await expect(resolveInRoot(root, "../outside/outside.circom", "path")).rejects.toBeInstanceOf(PathError);
  });

  test("reports a missing file", async () => {
    const { root } = await layout();
    await expect(resolveInRoot(root, "nope.circom", "path")).rejects.toThrow(
      `no such file: nope.circom (resolved against ${root})`,
    );
  });
});

describe("guardCircuit", () => {
  test("accepts a circuit whose includes stay inside the root", async () => {
    const { root } = await layout();
    await mkdir(join(root, "lib"));
    await writeFile(join(root, "lib", "l.circom"), "template L() { signal input a; }\n");
    await writeFile(join(root, "main.circom"), 'include "l.circom";\ntemplate M() { component l = L(); }\ncomponent main = M();\n');
    const guarded = await guardCircuit(config(root), "main.circom", ["lib"]);
    expect(guarded).toEqual({ source: join(root, "main.circom"), includeDirs: [join(root, "lib")] });
  });

  test("rejects a circuit that includes a file outside the root", async () => {
    const { root, outside } = await layout();
    await writeFile(join(root, "evil.circom"), `include "${join(outside, "outside.circom")}";\ncomponent main = O();\n`);
    await expect(guardCircuit(config(root), "evil.circom", [])).rejects.toThrow(
      /circuit evil\.circom includes .*outside\.circom, which is outside the allowed root/,
    );
  });

  test("rejects an include written without a space (circom accepts it)", async () => {
    const { root, outside } = await layout();
    await writeFile(join(root, "evil.circom"), `include"${join(outside, "outside.circom")}";\ncomponent main = O();\n`);
    await expect(guardCircuit(config(root), "evil.circom", [])).rejects.toThrow(/outside the allowed root/);
  });

  test("rejects '..' through a symlink that leaves the root on disk", async () => {
    const { root } = await layout();
    await mkdir(join(root, "a", "b"), { recursive: true });
    await symlink(join(root, "a", "b"), join(root, "link"));
    // On disk: root/a/b/../../../outside = <base>/outside. Textually: <base>/outside too far up, nonexistent.
    await writeFile(join(root, "evil.circom"), 'include "link/../../../outside/outside.circom";\ncomponent main = O();\n');
    await expect(guardCircuit(config(root), "evil.circom", [])).rejects.toThrow(/outside the allowed root/);
  });

  test("fails closed on an include it cannot resolve", async () => {
    const { root } = await layout();
    await writeFile(join(root, "m.circom"), 'include "missing.circom";\ncomponent main = M();\n');
    await expect(guardCircuit(config(root), "m.circom", [])).rejects.toThrow(
      /circuit m\.circom includes "missing\.circom" .*which was not found/,
    );
  });

  test("rejects an include dir outside the root", async () => {
    const { root, outside } = await layout();
    await expect(guardCircuit(config(root), "inside.circom", [outside])).rejects.toThrow(
      /include dir .* is outside the allowed root/,
    );
  });
});

describe("readConfig", () => {
  test("defaults to the working directory and a 120 s timeout", async () => {
    const { root } = await layout();
    expect(await readConfig({}, root)).toEqual({ root, timeoutMs: 120_000, env: {} });
  });

  test("reads CIRCOM_LENS_ROOT and CIRCOM_LENS_TIMEOUT_MS", async () => {
    const { root, outside } = await layout();
    const env = { CIRCOM_LENS_ROOT: outside, CIRCOM_LENS_TIMEOUT_MS: "5000" };
    expect(await readConfig(env, root)).toMatchObject({ root: outside, timeoutMs: 5000 });
  });

  test("refuses an implicit root of / or the home directory", async () => {
    const { root } = await layout();
    await expect(readConfig({}, "/")).rejects.toThrow(/working directory \/ is too broad.*set CIRCOM_LENS_ROOT/);
    await expect(readConfig({ HOME: root }, root)).rejects.toThrow(/is too broad/);
    // An explicit root is the user's choice.
    expect((await readConfig({ CIRCOM_LENS_ROOT: root, HOME: root }, "/")).root).toBe(root);
  });

  test("rejects a bad timeout or a missing root", async () => {
    const { root } = await layout();
    await expect(readConfig({ CIRCOM_LENS_TIMEOUT_MS: "5" }, root)).rejects.toThrow(
      'CIRCOM_LENS_TIMEOUT_MS must be an integer >= 1000, got "5"',
    );
    await expect(readConfig({ CIRCOM_LENS_ROOT: join(root, "nope") }, root)).rejects.toBeInstanceOf(ConfigError);
  });
});
