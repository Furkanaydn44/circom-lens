import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, test } from "vitest";

import { GitRefError, materializeAtRef } from "../src/index.js";

const exec = promisify(execFile);

const hasGit = await exec("git", ["--version"]).then(
  () => true,
  () => false,
);

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "circom-lens-git-"));
  dirs.push(d);
  return d;
}

/** A repo (under a path with a space and a non-ASCII letter) with `files` committed on HEAD. */
async function repo(files: Record<string, string>): Promise<string> {
  const root = join(await tempDir(), "repo with space İ");
  await mkdir(root);
  const git = (...args: string[]) =>
    exec("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  await git("init", "-q");
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(join(root, rel, ".."), { recursive: true });
    await writeFile(join(root, rel), content);
  }
  await git("add", "-A");
  await git("commit", "-q", "-m", "init");
  return root;
}

describe.skipIf(!hasGit)("materializeAtRef", () => {
  test("materializes the committed version, not the working copy", async () => {
    const root = await repo({ "circuits/c.circom": "v1" });
    await writeFile(join(root, "circuits", "c.circom"), "v2");
    const m = await materializeAtRef({ source: join(root, "circuits", "c.circom"), ref: "HEAD" });
    try {
      expect(await readFile(m.source, "utf8")).toBe("v1");
      expect(m.label).toBe("circuits/c.circom@HEAD");
    } finally {
      await m.cleanup();
    }
  });

  test("rejects a ref starting with '-'", async () => {
    const root = await repo({ "c.circom": "v1" });
    const out = join(await tempDir(), "x");
    await expect(materializeAtRef({ source: join(root, "c.circom"), ref: `--output=${out}` })).rejects.toThrow(
      GitRefError,
    );
    expect(existsSync(out)).toBe(false);
  });

  test("an empty ref is rejected", async () => {
    const root = await repo({ "c.circom": "v1" });
    await expect(materializeAtRef({ source: join(root, "c.circom"), ref: "" })).rejects.toThrow(GitRefError);
  });

  test("an unknown ref is a GitRefError", async () => {
    const root = await repo({ "c.circom": "v1" });
    await expect(materializeAtRef({ source: join(root, "c.circom"), ref: "nope" })).rejects.toThrow(
      'unknown git ref "nope"',
    );
  });

  test("a file missing at the ref is a GitRefError", async () => {
    const root = await repo({ "c.circom": "v1" });
    await writeFile(join(root, "new.circom"), "v1");
    await expect(materializeAtRef({ source: join(root, "new.circom"), ref: "HEAD" })).rejects.toThrow(
      "new.circom does not exist at HEAD",
    );
  });

  test("a file outside any git repository is a GitRefError", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "c.circom"), "v1");
    await expect(materializeAtRef({ source: join(dir, "c.circom"), ref: "HEAD" })).rejects.toThrow(
      /c\.circom is not inside a git repository/,
    );
  });

  test("remaps an include dir inside the repo and keeps one outside", async () => {
    const root = await repo({ "c.circom": "v1", "lib/l.circom": "lib" });
    const outside = await tempDir();
    const m = await materializeAtRef({
      source: join(root, "c.circom"),
      ref: "HEAD",
      includeDirs: [join(root, "lib"), outside],
    });
    try {
      expect(m.includeDirs[0]).not.toBe(join(root, "lib"));
      expect(await readFile(join(m.includeDirs[0]!, "l.circom"), "utf8")).toBe("lib");
      expect(m.includeDirs[1]).toBe(outside);
    } finally {
      await m.cleanup();
    }
  });

  test("cleanup removes the materialized tree", async () => {
    const root = await repo({ "c.circom": "v1" });
    const m = await materializeAtRef({ source: join(root, "c.circom"), ref: "HEAD" });
    expect(existsSync(m.source)).toBe(true);
    await m.cleanup();
    expect(existsSync(m.source)).toBe(false);
  });

  test("includes submodule contents as committed at the ref", async () => {
    const lib = await repo({ "circuits/b.circom": "lib v1" });
    const root = await repo({ "main.circom": "main" });
    const git = (...args: string[]) =>
      exec("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "protocol.file.allow=always", ...args]);
    await git("submodule", "add", "-q", lib, "circomlib");
    await git("commit", "-q", "-m", "add lib");
    await writeFile(join(root, "circomlib", "circuits", "b.circom"), "lib v2 (uncommitted)");

    const m = await materializeAtRef({ source: join(root, "main.circom"), ref: "HEAD" });
    try {
      expect(await readFile(join(m.tree, "circomlib", "circuits", "b.circom"), "utf8")).toBe("lib v1");
    } finally {
      await m.cleanup();
    }
  });

  test("a submodule that is not checked out is a GitRefError naming it", async () => {
    const lib = await repo({ "b.circom": "lib v1" });
    const root = await repo({ "main.circom": "main" });
    const git = (...args: string[]) =>
      exec("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "protocol.file.allow=always", ...args]);
    await git("submodule", "add", "-q", lib, "circomlib");
    await git("commit", "-q", "-m", "add lib");
    await git("submodule", "deinit", "-q", "-f", "circomlib");

    await expect(materializeAtRef({ source: join(root, "main.circom"), ref: "HEAD" })).rejects.toThrow(
      /submodule circomlib is not checked out/,
    );
  });
});
