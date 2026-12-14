import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, test } from "vitest";

import { writeSlowCircom } from "../../core/test/helpers/slow-circom.js";
import { call, connect, text } from "./helpers.js";

const FIXTURES = await realpath(join(import.meta.dirname, "..", "..", "core", "test", "fixtures"));
const config = { root: FIXTURES, timeoutMs: 120_000, env: process.env };

describe("server", () => {
  test("lists the tools", async () => {
    const client = await connect(config);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["compile_circuit", "constraint_breakdown", "diff_circuits", "estimate_costs"]);
  });
});

describe("prompts", () => {
  test("lists the prompts", async () => {
    const { prompts } = await (await connect(config)).listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["optimize-circuit", "review-circuit-cost"]);
  });

  test("optimize-circuit names the path and the workflow", async () => {
    const r = await (await connect(config)).getPrompt({ name: "optimize-circuit", arguments: { path: "a.circom" } });
    expect(r.messages).toHaveLength(1);
    const msg = r.messages[0]!;
    expect(msg.role).toBe("user");
    const body = msg.content.type === "text" ? msg.content.text : "";
    expect(body).toContain("constraint_breakdown on it twice");
    expect(body).toContain('group_by "template" with sort_by "self"');
    expect(body).toContain("a.circom");
  });

  test("review-circuit-cost defaults to groth16 and takes fflonk", async () => {
    const client = await connect(config);
    const body = async (args: Record<string, string>) => {
      const r = await client.getPrompt({ name: "review-circuit-cost", arguments: args });
      const c = r.messages[0]!.content;
      return c.type === "text" ? c.text : "";
    };
    expect(await body({ path: "a.circom" })).toContain('proof_system "groth16"');
    expect(await body({ path: "a.circom", proof_system: "fflonk" })).toContain('proof_system "fflonk"');
  });
});

describe("estimate_costs", () => {
  test("returns the gas range as structured content", async () => {
    const client = await connect(config);
    const r = await call(client, "estimate_costs", { proof_system: "groth16", public_inputs: 3 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ gas: { low: 206_940, high: 207_140 } });
    expect(text(r)).toMatch(/^groth16 verifier ≈/);
  });

  test("plonk returns a measured estimate", async () => {
    const client = await connect(config);
    const r = await call(client, "estimate_costs", { proof_system: "plonk", public_inputs: 1 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ confidence: "measured", gas: { low: 262_630, high: 267_830 } });
  });

  test.each([9007199254740992, 10001])("rejects unsupported signal count %i", async (count) => {
    const r = await call(await connect(config), "estimate_costs", { proof_system: "groth16", public_inputs: count });
    expect(r.isError).toBe(true);
  });

  test("keeps the supported upper boundary", async () => {
    const r = await call(await connect(config), "estimate_costs", { proof_system: "groth16", public_inputs: 10000 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ publicSignals: 10000, confidence: "extrapolated", fitsContractSizeLimit: false });
  });

  test("invalid input is rejected by schema validation", async () => {
    const client = await connect(config);
    const outcome = await call(client, "estimate_costs", { proof_system: "groth16", public_inputs: -1 }).then(
      (r) => (r.isError ? "isError" : "ok"),
      (e: unknown) => (e instanceof McpError ? `McpError:${e.code}` : "other"),
    );
    // SDK 1.32 reports schema violations as an isError result, not a protocol error.
    expect(outcome).toBe("isError");
  });
});

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

async function withTempRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "circom-lens-mcp-")));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe.skipIf(!hasCircom)("compile_circuit", () => {
  test("reports totals for a circuit that compiles", async () => {
    const r = await call(await connect(config), "compile_circuit", { path: "circom/nested.circom" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ success: true, optimization: "O0", totals: { constraints: 4 } });
  });

  test("a circom compile error is a successful call with success: false", async () => {
    const r = await call(await connect(config), "compile_circuit", { path: "compile/broken.circom" });
    expect(r.isError).toBeFalsy();
    const report = r.structuredContent as { success: boolean; errors: { line: number }[] };
    expect(report.success).toBe(false);
    expect(report.errors[0]!.line).toBe(6);
  });

  test("a timeout is an isError result and the server keeps working", async () => {
    await withTempRoot(async (root) => {
      await writeFile(join(root, "c.circom"), "template T() { signal input a; }\ncomponent main = T();\n");
      const client = await connect({ root, timeoutMs: 300, env: { CIRCOM_PATH: await writeSlowCircom(root) } });
      const r = await call(client, "compile_circuit", { path: "c.circom" });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/did not finish within 300 ms/);
      const next = await call(client, "estimate_costs", { proof_system: "groth16", public_inputs: 1 });
      expect(next.isError).toBeFalsy();
    });
  });
});

describe.skipIf(!hasCircom)("constraint_breakdown", () => {
  test("ranks components at O0 by default", async () => {
    const r = await call(await connect(config), "constraint_breakdown", { path: "circom/nested.circom" });
    expect(r.isError).toBeFalsy();
    const result = r.structuredContent as { rows: { path: string }[] };
    expect(result.rows[0]!.path).toBe("main");
    expect(r.structuredContent).toMatchObject({ optimization: "O0", attribution: "heuristic" });
  });

  test("group_by template returns template rows", async () => {
    const r = await call(await connect(config), "constraint_breakdown", {
      path: "circom/templates.circom",
      group_by: "template",
    });
    const result = r.structuredContent as { rows: { template: string; instances: number }[] };
    expect(result.rows).toContainEqual(expect.objectContaining({ template: "Mul", instances: 4 }));
  });

  test("sort_by self ranks template rows by their own non-linear constraints", async () => {
    const r = await call(await connect(config), "constraint_breakdown", {
      path: "circom/templates.circom",
      group_by: "template",
      sort_by: "self",
    });
    expect(r.isError).toBeFalsy();
    const selfs = (r.structuredContent as { rows: { selfNonLinear: number }[] }).rows.map((x) => x.selfNonLinear);
    expect(selfs).toEqual([...selfs].sort((a, b) => b - a));
  });

  test("sort_by self needs group_by template", async () => {
    const r = await call(await connect(config), "constraint_breakdown", { path: "circom/nested.circom", sort_by: "self" });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('sort_by "self" needs group_by "template"');
  });

  test("a path outside the root is an isError result", async () => {
    const r = await call(await connect(config), "constraint_breakdown", { path: "../../../../package.json" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("outside the allowed root");
  });

  test("a compile error is an isError result with diagnostics", async () => {
    const r = await call(await connect(config), "constraint_breakdown", { path: "compile/broken.circom" });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/broken\.circom:6:5: error\[P1012\]/);
  });

  test("results stay small for a circuit with hundreds of components", async () => {
    await withTempRoot(async (root) => {
      await writeFile(
        join(root, "big.circom"),
        `pragma circom 2.0.0;
template Leaf() { signal input a; signal output b; b <== a * a; }
template Main() {
  signal input x;
  signal output y;
  component c[300];
  c[0] = Leaf();
  c[0].a <== x;
  for (var i = 1; i < 300; i++) { c[i] = Leaf(); c[i].a <== c[i - 1].b; }
  y <== c[299].b;
}
component main = Main();
`,
      );
      const client = await connect({ root, timeoutMs: 120_000, env: process.env });
      for (const group_by of ["instance", "template"]) {
        const r = await call(client, "constraint_breakdown", { path: "big.circom", group_by });
        expect(r.isError).toBeFalsy();
        expect(text(r).length).toBeLessThan(20_000);
      }
      const r = await call(client, "constraint_breakdown", { path: "big.circom" });
      const result = r.structuredContent as { rows: unknown[]; truncated: boolean };
      expect(result.rows).toHaveLength(15);
      expect(result.truncated).toBe(true);
    });
  });
});

const hasGit = await promisify(execFile)("git", ["--version"]).then(
  () => true,
  () => false,
);

const ONE = "template T() { signal input a; signal output b; b <== a * a; }\ncomponent main = T();\n";
const TWO = "template T() { signal input a; signal output b; signal m; m <== a * a; b <== m * a; }\ncomponent main = T();\n";

describe.skipIf(!hasCircom)("diff_circuits", () => {
  test("compares two files", async () => {
    const client = await connect(config);
    const r = await call(client, "diff_circuits", {
      before_path: "circom/multiplier.circom",
      after_path: "circom/nested.circom",
    });
    expect(r.isError).toBeFalsy();
    const d = r.structuredContent as {
      before: { totals: { constraints: number } };
      after: { totals: { constraints: number } };
      totalDelta: { constraints: number };
    };
    expect(d.totalDelta.constraints).toBe(d.after.totals.constraints - d.before.totals.constraints);
    expect(d.totalDelta.constraints).not.toBe(0);
  });

  test.skipIf(!hasGit)("compares the working copy with a git ref", async () => {
    await withTempRoot(async (root) => {
      const git = (...args: string[]) =>
        promisify(execFile)("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
      await git("init", "-q");
      await writeFile(join(root, "c.circom"), ONE);
      await git("add", "-A");
      await git("commit", "-q", "-m", "init");
      await writeFile(join(root, "c.circom"), TWO);
      const client = await connect({ root, timeoutMs: 120_000, env: process.env });
      const r = await call(client, "diff_circuits", { after_path: "c.circom", git_ref: "HEAD" });
      expect(r.isError).toBeFalsy();
      const d = r.structuredContent as { before: { source: string }; totalDelta: { constraints: number } };
      expect(d.totalDelta.constraints).toBeGreaterThan(0);
      expect(d.before.source).toBe("c.circom@HEAD");
    });
  });

  test.skipIf(!hasGit)("the git_ref side is guarded like the working copy", async () => {
    await withTempRoot(async (base) => {
      const root = join(base, "repo");
      const outside = join(base, "outside");
      await mkdir(root);
      await mkdir(outside);
      await writeFile(join(outside, "secret.circom"), "SECRET_TOKEN_abc123\n");
      const git = (...args: string[]) =>
        promisify(execFile)("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
      await git("init", "-q");
      await writeFile(join(root, "c.circom"), `include "${join(outside, "secret.circom")}";\n${ONE}`);
      await git("add", "-A");
      await git("commit", "-q", "-m", "evil");
      await writeFile(join(root, "c.circom"), ONE);
      const client = await connect({ root, timeoutMs: 120_000, env: process.env });
      const r = await call(client, "diff_circuits", { after_path: "c.circom", git_ref: "HEAD" });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/outside the allowed root/);
      expect(text(r)).not.toContain("SECRET_TOKEN");
      expect(text(r)).not.toContain("circom-lens-ref-");
    });
  });

  test.skipIf(!hasGit)("a committed symlink cannot steer the git_ref side's includes outside the root", async () => {
    await withTempRoot(async (base) => {
      const root = join(base, "repo");
      const outside = join(base, "outside");
      await mkdir(join(root, "sub"), { recursive: true });
      await mkdir(outside);
      await writeFile(join(outside, "secret.circom"), "SECRET_TOKEN_abc123\n");
      const git = (...args: string[]) =>
        promisify(execFile)("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
      await git("init", "-q");
      // c.circom -> sub/real.circom, which includes "x.circom": circom looks next to c.circom (x.circom ->
      // outside), a scanner following the symlink would look at the harmless decoy sub/x.circom.
      await writeFile(join(root, "sub", "real.circom"), `include "x.circom";\n${ONE}`);
      await writeFile(join(root, "sub", "x.circom"), "template D() { signal input a; }\n");
      await symlink(join("sub", "real.circom"), join(root, "c.circom"));
      await symlink(join(outside, "secret.circom"), join(root, "x.circom"));
      await git("add", "-A");
      await git("commit", "-q", "-m", "evil");
      await rm(join(root, "c.circom"));
      await rm(join(root, "x.circom"));
      await writeFile(join(root, "c.circom"), ONE);
      const client = await connect({ root, timeoutMs: 120_000, env: process.env });
      const r = await call(client, "diff_circuits", { after_path: "c.circom", git_ref: "HEAD" });
      expect(text(r)).not.toContain("SECRET_TOKEN");
    });
  });

  test("needs exactly one of before_path and git_ref", async () => {
    const client = await connect(config);
    for (const args of [
      { after_path: "circom/nested.circom" },
      { after_path: "circom/nested.circom", before_path: "circom/multiplier.circom", git_ref: "HEAD" },
    ]) {
      const r = await call(client, "diff_circuits", args);
      expect(r.isError).toBe(true);
      expect(text(r)).toBe("pass exactly one of before_path or git_ref");
    }
  });

  test("an option-like git ref is rejected", async () => {
    const r = await call(await connect(config), "diff_circuits", {
      after_path: "circom/nested.circom",
      git_ref: "--output=/tmp/x",
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/invalid git ref/);
  });

  test("a before_path outside the root is an isError result", async () => {
    const r = await call(await connect(config), "diff_circuits", {
      after_path: "circom/nested.circom",
      before_path: "../../../../package.json",
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("outside the allowed root");
  });

  test("honours the server's compile timeout", async () => {
    await withTempRoot(async (root) => {
      await writeFile(join(root, "a.circom"), ONE);
      await writeFile(join(root, "b.circom"), TWO);
      const client = await connect({ root, timeoutMs: 300, env: { CIRCOM_PATH: await writeSlowCircom(root) } });
      const r = await call(client, "diff_circuits", { before_path: "a.circom", after_path: "b.circom" });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/did not finish within 300 ms/);
    });
  });
});
