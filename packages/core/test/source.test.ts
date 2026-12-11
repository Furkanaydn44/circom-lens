import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { SourceFileError, scanSource } from "../src/index.js";

const TEMPLATES = join(import.meta.dirname, "fixtures", "circom", "templates.circom");

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

/** Write `files` (relative path -> content) into a fresh temp dir and return its path. */
async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "circom-lens-scan-"));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), content);
  }
  return root;
}

describe("scanSource", () => {
  test("finds main and per-template component variables", async () => {
    const scan = await scanSource(TEMPLATES);
    expect(scan.mainTemplate).toBe("Top");
    expect(scan.templates.get("Top")!.get("p")).toEqual(["Pick"]);
    expect(scan.templates.get("Pick")!.get("m")).toEqual(["Mul"]);
    expect(scan.templates.get("Mul")!.size).toBe(0);
    expect(scan.issues).toEqual([]);
  });

  test("ignores comments and function calls", async () => {
    const root = await tree({
      "main.circom": `
        function f(n) { return n; }
        template Real() { signal input a; }
        template Fake() { signal input a; }
        template T() {
          // c = Fake();
          /* d = Fake(); */
          var k = f(2);
          component r = Real();
        }
        component main = T();
      `,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect([...scan.templates.get("T")!.entries()]).toEqual([["r", ["Real"]]]);
  });

  test("does not mistake comparisons or signal assignments for component assignments", async () => {
    const root = await tree({
      "main.circom": `
        template A() { signal input a; signal output c; c <== a; }
        template T() {
          signal x;
          signal y;
          x <== A()(1);
          y <-- 2;
          var z = 1;
          if (z == A()) { }
        }
        component main = T();
      `,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.templates.get("T")!.size).toBe(0);
  });

  test("sees parallel component assignments", async () => {
    const root = await tree({
      "main.circom": `
        template Mul() { signal input a; }
        template T() {
          component par[2];
          for (var i = 0; i < 2; i++) { par[i] = parallel Mul(); }
        }
        component main = T();
      `,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.templates.get("T")!.get("par")).toEqual(["Mul"]);
  });

  test("records every candidate of a branch-assigned component", async () => {
    const root = await tree({
      "main.circom": `
        template A() { signal input a; }
        template B() { signal input a; }
        template T(n) {
          component m;
          if (n == 1) { m = A(); } else { m = B(); }
          component arr[2];
          for (var i = 0; i < 2; i++) { arr[i] = A(); }
        }
        component main {public [x]} = T(1);
      `,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.mainTemplate).toBe("T");
    expect(scan.templates.get("T")!.get("m")).toEqual(["A", "B"]);
    expect(scan.templates.get("T")!.get("arr")).toEqual(["A"]);
  });

  test("resolves includes relative to the file, then include dirs, and nested chains", async () => {
    const root = await tree({
      "src/main.circom": `include "lib/a.circom";\ntemplate M() { component a = A(); }\ncomponent main = M();`,
      "src/lib/a.circom": `include "circomlib/circuits/b.circom";\ntemplate A() { component b = B(); }`,
      "node_modules/circomlib/circuits/b.circom": `template B() { signal input x; }`,
    });
    const scan = await scanSource(join(root, "src", "main.circom"), [join(root, "node_modules")]);
    expect([...scan.templates.keys()].sort()).toEqual(["A", "B", "M"]);
    expect(scan.templates.get("A")!.get("b")).toEqual(["B"]);
    expect(scan.issues).toEqual([]);
  });

  test("lists every scanned file, entry first", async () => {
    const root = await tree({
      "src/main.circom": `include "lib/a.circom";\ntemplate M() { component a = A(); }\ncomponent main = M();`,
      "src/lib/a.circom": `include "circomlib/circuits/b.circom";\ntemplate A() { component b = B(); }`,
      "node_modules/circomlib/circuits/b.circom": `template B() { signal input x; }`,
    });
    const scan = await scanSource(join(root, "src", "main.circom"), [join(root, "node_modules")]);
    const real = await realpath(root);
    expect(scan.files).toEqual([
      join(real, "src", "main.circom"),
      join(real, "src", "lib", "a.circom"),
      join(real, "node_modules", "circomlib", "circuits", "b.circom"),
    ]);
  });

  test("reports a missing include as an issue and keeps scanning", async () => {
    const root = await tree({
      "main.circom": `include "nope.circom";\ntemplate M() { signal input a; }\ncomponent main = M();`,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.issues).toHaveLength(1);
    expect(scan.issues[0]).toMatch(/include "nope.circom" from .*main.circom not found/);
    expect(scan.templates.has("M")).toBe(true);
    expect(scan.mainTemplate).toBe("M");
  });

  test("handles parallel/custom templates and include cycles", async () => {
    const root = await tree({
      "main.circom": `include "b.circom";\ntemplate parallel P() { component q = Q(); }\ncomponent main = parallel P();`,
      "b.circom": `include "main.circom";\ntemplate custom Q() { signal input a; }`,
    });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.mainTemplate).toBe("P");
    expect(scan.templates.get("P")!.get("q")).toEqual(["Q"]);
    expect(scan.issues).toEqual([]);
  });

  test("finds an include with no space before the quote, like circom does", async () => {
    const root = await tree({ "main.circom": 'include"b.circom";\ncomponent main = B();', "b.circom": "template B() { signal input a; }" });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.templates.has("B")).toBe(true);
    expect(scan.unresolvedIncludes).toEqual([]);
  });

  test("resolves '..' after symlinks, as the filesystem (and circom) does", async () => {
    // link -> a/b, so link/../c.circom is a/c.circom on disk, while a textual resolve gives ./c.circom.
    const root = await tree({
      "a/b/x": "",
      "a/c.circom": "template Disk() { signal input a; }",
      "c.circom": "template Text() { signal input a; }",
    });
    await symlink(join(root, "a", "b"), join(root, "link"));
    await writeFile(join(root, "main.circom"), 'include "link/../c.circom";\ncomponent main = Disk();');
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.templates.has("Disk")).toBe(true);
    expect(scan.templates.has("Text")).toBe(false);
    expect(scan.files).toContain(join(await realpath(root), "a", "c.circom"));
  });

  test("resolves the entry file's includes next to the path as given, not its symlink target (as circom does)", async () => {
    const root = await tree({
      "sub/real.circom": 'include "x.circom";\ncomponent main = Given();',
      "sub/x.circom": "template Target() { signal input a; }",
      "x.circom": "template Given() { signal input a; }",
    });
    await symlink(join(root, "sub", "real.circom"), join(root, "c.circom"));
    const scan = await scanSource(join(root, "c.circom"));
    expect(scan.templates.has("Given")).toBe(true);
    expect(scan.templates.has("Target")).toBe(false);
    // The entry is still listed by its real path, so a root check sees where it really is.
    expect(scan.files[0]).toBe(join(await realpath(root), "sub", "real.circom"));
  });

  test("lists includes it could not resolve", async () => {
    const root = await tree({ "main.circom": 'include "nope.circom";\ntemplate M() { signal input a; }\ncomponent main = M();' });
    const scan = await scanSource(join(root, "main.circom"));
    expect(scan.unresolvedIncludes).toEqual([{ include: "nope.circom", from: join(await realpath(root), "main.circom") }]);
  });

  test("an unreadable entry file is a SourceFileError", async () => {
    const root = await tree({});
    await expect(scanSource(join(root, "missing.circom"))).rejects.toThrow(SourceFileError);
  });
});
