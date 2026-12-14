import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import { run } from "../src/run.js";

const FIXTURES = join(import.meta.dirname, "..", "..", "core", "test", "fixtures", "circom");
const NESTED = join(FIXTURES, "nested.circom");
const ARRAYS = join(FIXTURES, "arrays.circom");
const TEMPLATES = join(FIXTURES, "templates.circom");
const MULTIPLIER = join(FIXTURES, "multiplier.circom");

async function cli(argv: string[], env: Record<string, string | undefined> = process.env) {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s),
    env,
  });
  return { code, stdout, stderr };
}

describe("help", () => {
  test("--help prints the global usage", async () => {
    const r = await cli(["--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("circom-lens breakdown");
    expect(r.stdout).toContain("circom-lens cost");
    expect(r.stdout).toContain("circom-lens diff");
  });

  test.each(["breakdown", "cost", "diff"])("%s --help prints that command's usage", async (command) => {
    const r = await cli([command, "--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`circom-lens ${command} `);
  });
});

describe("cost", () => {
  test("prints the estimate for a public signal count", async () => {
    const r = await cli(["cost", "--system", "groth16", "--public-inputs", "3"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("groth16 verifier ≈ 207k gas for 3 public signals");
    expect(r.stdout).toContain("formula: 186.8k + 6.75k·n (±0.1k)");
    expect(r.stdout).toContain("- verifier gas depends on the proof system and the number of public signals");
    expect(r.stdout).toContain("Hashing the 3 public signals");
  });

  test("--json prints the estimate object", async () => {
    const r = await cli(["cost", "--system", "fflonk", "--public-inputs", "0", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ proofSystem: "fflonk", gas: { low: 185_790, high: 186_390 } });
  });

  test.each(["9007199254740993", "9007199254740992", "9".repeat(310), "10001"])(
    "rejects out-of-range public signal count %s without an estimate",
    async (value) => {
      const r = await cli(["cost", "--system", "groth16", "--public-inputs", value, "--json"]);
      expect(r.code).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain("--public-inputs");
      expect(r.stderr).toMatch(/safe integer|10000/);
    },
  );

  test.each([0, 32, 10000])("preserves exact supported signal count %i", async (count) => {
    const r = await cli(["cost", "--system", "groth16", "--public-inputs", String(count), "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).publicSignals).toBe(count);
  });

  test("plonk is measured like the other systems", async () => {
    const r = await cli(["cost", "--system", "plonk", "--public-inputs", "1"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^plonk verifier ≈ 263k–268k gas for 1 public signal \(measured, snarkjs 0\.7\.6\)$/m);
  });

  test.each([
    [["cost", "--system", "groth16"]],
    [["cost", "--public-inputs", "2"]],
    [["cost", "--system", "foo", "--public-inputs", "2"]],
    [["cost", "--system", "groth16", "--public-inputs", "-1"]],
    [["cost", "x.circom", "--system", "groth16", "--public-inputs", "2"]],
  ])("%j is a usage error", async (argv) => {
    expect((await cli(argv)).code).toBe(2);
  });
});

describe("diff usage errors", () => {
  test.each([
    [["diff", "a.circom"]],
    [["diff", "a.circom", "b.circom", "c.circom"]],
    [["diff", "a.circom", "b.circom", "--ref", "HEAD"]],
    [["diff", "a.circom", "b.circom", "--by", "foo"]],
  ])("%j is a usage error", async (argv) => {
    const r = await cli(argv);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("circom-lens diff ");
  });
});

describe("usage errors", () => {
  test("an unknown command prints usage and exits 2", async () => {
    const r = await cli(["frobnicate"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Usage:");
  });

  test("a non-numeric --top exits 2", async () => {
    expect((await cli(["breakdown", NESTED, "--top", "abc"])).code).toBe(2);
  });

  test("two optimization flags exit 2", async () => {
    expect((await cli(["breakdown", NESTED, "--O0", "--O2"])).code).toBe(2);
  });

  test("an unknown --by value exits 2", async () => {
    const r = await cli(["breakdown", NESTED, "--by", "foo"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('--by must be "instance" or "template"');
  });

  test("a missing circuit argument exits 2", async () => {
    expect((await cli(["breakdown"])).code).toBe(2);
  });
});

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

describe.skipIf(!hasCircom)("breakdown", () => {
  test("prints a table with the components and the summary", async () => {
    const r = await cli(["breakdown", NESTED, "--O0"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^ {2}main\.m\s/m);
    expect(r.stdout).toContain("1 non-linear constraints (4 total) at O0; largest component: main.m (100% of non-linear)");
    expect(r.stdout).toContain(
      "% = share of non-linear constraints. At O0, TOTAL includes linear constraints that O1/O2 builds mostly remove.",
    );
  });

  test("the table columns are COMPONENT, NON-LINEAR, %, TOTAL, SELF", async () => {
    const r = await cli(["breakdown", NESTED]);
    expect(r.stdout.split("\n")[0]!.trim().split(/\s+/)).toEqual(["COMPONENT", "NON-LINEAR", "%", "TOTAL", "SELF"]);
  });

  test("at O1 the footer points back to the O0 default", async () => {
    const r = await cli(["breakdown", NESTED, "--O1"]);
    expect(r.stdout).toContain(
      "% = share of non-linear constraints. Attribution is heuristic; --O0 (the default) attributes most faithfully.",
    );
  });

  test("indents by depth and aligns the number columns", async () => {
    const r = await cli(["breakdown", ARRAYS, "--O0"]);
    const lines = r.stdout.split("\n");
    const header = lines[0]!;
    const rows = lines.slice(1, lines.indexOf(""));
    expect(rows.find((l) => l.startsWith("    main.sq[0].m "))).toBeDefined();
    for (const row of rows) expect(row.length).toBe(header.length);
  });

  test("lists each component under its parent, largest sibling first", async () => {
    const r = await cli(["breakdown", ARRAYS, "--O0"]);
    const paths = r.stdout
      .split("\n")
      .slice(1, r.stdout.split("\n").indexOf(""))
      .map((l) => l.trim().split(/\s+/)[0]);
    expect(paths).toEqual(["main", "main.sq[0]", "main.sq[0].m", "main.sq[1]", "main.sq[1].m", "main.ob"]);
  });

  test("--json prints the bounded breakdown result", async () => {
    const r = await cli(["breakdown", NESTED, "--json"]);
    expect(r.code).toBe(0);
    const result = JSON.parse(r.stdout) as { attribution: string; rows: unknown[]; optimization: string };
    expect(result.attribution).toBe("heuristic");
    expect(result.optimization).toBe("O0");
    expect(result.rows.length).toBeLessThanOrEqual(15);
  });

  test("--top limits the rows and says how many were omitted", async () => {
    const r = await cli(["breakdown", ARRAYS, "--O0", "--top", "1"]);
    const lines = r.stdout.split("\n");
    expect(lines.slice(1, lines.indexOf(""))).toHaveLength(1);
    expect(r.stdout).toMatch(/5 more components not shown/);
  });

  test("a missing file exits 1 without a stack trace", async () => {
    const r = await cli(["breakdown", join(FIXTURES, "nope.circom")]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("no such circuit file");
    expect(r.stderr).not.toMatch(/^\s+at /m);
  });

  test("a missing circom binary exits 1 with the install link", async () => {
    const r = await cli(["breakdown", NESTED], { ...process.env, CIRCOM_PATH: "/nonexistent/circom" });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("https://docs.circom.io/getting-started/installation/");
  });

  test("compile errors list circom's diagnostics", async () => {
    const broken = join(FIXTURES, "..", "compile", "broken.circom");
    const r = await cli(["breakdown", broken]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/broken\.circom:6:5: error\[P1012\]: illegal expression/);
  });

  test("cost <file.circom> counts the circuit's public signals", async () => {
    const r = await cli(["cost", MULTIPLIER, "--system", "groth16"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^groth16 verifier ≈ \S+ gas for \d+ public signals? \(measured, snarkjs 0\.7\.6\)$/m);
  });

  test("--by template prints one row per template name", async () => {
    const r = await cli(["breakdown", TEMPLATES, "--by", "template"]);
    expect(r.code).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines[0]!.trim().split(/\s+/)).toEqual(["TEMPLATE", "INSTANCES", "VARIANTS", "NON-LINEAR", "%", "TOTAL", "SELF", "EXAMPLE"]);
    const mul = lines.find((l) => l.startsWith("Mul "))!;
    expect(mul.trim().split(/\s+/)[1]).toBe("4");
    expect(r.stdout).toMatch(/^3 templates; heaviest: /m);
    const pick = lines.find((l) => l.startsWith("Pick "))!;
    expect(pick.trim().split(/\s+/).slice(1, 3)).toEqual(["2", "2"]);
    expect(r.stdout).toContain("% = share of non-linear constraints.");
  });

  test("--by template --json explains unnamed templates in templateNameIssues", async () => {
    const dir = await mkdtemp(join(tmpdir(), "circom-lens-cli-"));
    try {
      const file = join(dir, "c.circom");
      await writeFile(
        file,
        `pragma circom 2.2.0;
template Sq() { signal input a; signal output b; b <== a * a; }
template T() {
  signal input x;
  signal output y;
  var idx[2] = [1, 0];
  component c[2];
  for (var i = 0; i < 2; i++) { c[idx[i]] = Sq(); c[idx[i]].a <== x; }
  y <== c[0].b + c[1].b;
}
component main = T();
`,
      );
      const r = await cli(["breakdown", file, "--by", "template", "--json"]);
      expect(r.code).toBe(0);
      const result = JSON.parse(r.stdout) as { unnamedTemplates: number; templateNameIssues: string[] };
      expect(result.unnamedTemplates).toBe(1);
      expect(result.templateNameIssues).toEqual(['no component assignment for "c" found in template T (e.g. main.c[0])']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("--sort self ranks templates by their own constraints", async () => {
    const r = await cli(["breakdown", TEMPLATES, "--by", "template", "--sort", "self", "--json"]);
    expect(r.code).toBe(0);
    const result = JSON.parse(r.stdout) as { sort: string; rows: { selfNonLinear: number }[] };
    expect(result.sort).toBe("self");
    const selfs = result.rows.map((x) => x.selfNonLinear);
    expect(selfs).toEqual([...selfs].sort((a, b) => b - a));
  });

  test("--sort self shows the templates' own counts in the table", async () => {
    const r = await cli(["breakdown", TEMPLATES, "--by", "template", "--sort", "self"]);
    expect(r.code).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines[0]!.trim().split(/\s+/)).toEqual(["TEMPLATE", "INSTANCES", "VARIANTS", "SELF-NL", "%", "SELF", "EXAMPLE"]);
    expect(r.stdout).toContain("% = share of non-linear constraints generated by the template itself.");
  });

  test("--sort without --by template is a usage error", async () => {
    const r = await cli(["breakdown", NESTED, "--sort", "self"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--sort needs --by template");
  });

  test("--by template --json prints the template breakdown", async () => {
    const r = await cli(["breakdown", TEMPLATES, "--by", "template", "--json"]);
    expect(r.code).toBe(0);
    const result = JSON.parse(r.stdout) as { groupBy: string; rows: { template: string }[] };
    expect(result.groupBy).toBe("template");
    expect(result.rows.map((x) => x.template)).toContain("Pick");
  });

  test("diff prints a ranked table of changed components", async () => {
    const r = await cli(["diff", MULTIPLIER, NESTED]);
    expect(r.code).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines[0]!.trim().split(/\s{2,}/)).toEqual(["COMPONENT", "NL BEFORE", "NL AFTER", "Δ NL", "Δ TOTAL", "STATUS"]);
    expect(r.stdout).toMatch(/^non-linear \d+ → \d+ /m);
    expect(r.stdout).toMatch(/^main\.m\s+-\s+\d+\s+\+\d+\s+\+\d+\s+added$/m);
    expect(r.stdout).toContain("Attribution is heuristic; deltas compare the same optimization level on both sides.");
  });

  test("diff with no changes prints only the summary, no empty table", async () => {
    const r = await cli(["diff", NESTED, NESTED]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^no constraint changes \(1 non-linear, 4 total\) at O0/);
  });

  test("diff --by template labels the first column TEMPLATE", async () => {
    const r = await cli(["diff", MULTIPLIER, NESTED, "--by", "template"]);
    expect(r.code).toBe(0);
    expect(r.stdout.split("\n")[0]).toMatch(/^TEMPLATE\s/);
  });

  test("diff --json prints the diff result", async () => {
    const r = await cli(["diff", MULTIPLIER, NESTED, "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ groupBy: "instance", optimization: "O0" });
  });

  test("diff --ref with an unknown ref exits 1", async () => {
    const r = await cli(["diff", NESTED, "--ref", "no-such-ref-xyz"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('unknown git ref "no-such-ref-xyz"');
  });
});

describe.skipIf(!hasCircom)("breakdown --html", () => {
  async function inTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "circom-lens-cli-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  test("writes a flamegraph and keeps the table on stdout", async () => {
    await inTemp(async (dir) => {
      const out = join(dir, "f.html");
      const r = await cli(["breakdown", ARRAYS, "--html", out]);
      expect(r.code).toBe(0);
      const html = await readFile(out, "utf8");
      expect(html.startsWith("<!doctype html>")).toBe(true);
      expect(html).toContain('data-path="main.sq[0]"');
      expect(r.stderr).toContain(`wrote flamegraph: ${out}`);
      expect(r.stdout).toMatch(/^ {2}main\.sq\[0\]\s/m);
    });
  });

  test("--json stays pure JSON on stdout, also with --by template", async () => {
    await inTemp(async (dir) => {
      const out = join(dir, "f.html");
      const r = await cli(["breakdown", TEMPLATES, "--by", "template", "--json", "--html", out]);
      expect(r.code).toBe(0);
      expect(() => JSON.parse(r.stdout) as unknown).not.toThrow();
      // The flamegraph always draws the instance tree.
      expect(await readFile(out, "utf8")).toContain('data-path="main.p[0]"');
    });
  });

  test("an unwritable path exits 1", async () => {
    const r = await cli(["breakdown", ARRAYS, "--html", "/nonexistent-dir/f.html"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("cannot write /nonexistent-dir/f.html");
  });
});

test("breakdown --html without a value is a usage error", async () => {
  const r = await cli(["breakdown", ARRAYS, "--html"]);
  expect(r.code).toBe(2);
});
