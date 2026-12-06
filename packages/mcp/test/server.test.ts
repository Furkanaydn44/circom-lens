import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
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
    expect(tools.map((t) => t.name).sort()).toEqual(["compile_circuit", "constraint_breakdown", "estimate_costs"]);
  });
});

describe("estimate_costs", () => {
  test("returns the gas range as structured content", async () => {
    const client = await connect(config);
    const r = await call(client, "estimate_costs", { proof_system: "groth16", public_inputs: 3 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ gas: { low: 199_000, high: 228_480 } });
    expect(text(r)).toMatch(/^groth16 verifier ≈/);
  });

  test("plonk is an isError result with the reason", async () => {
    const client = await connect(config);
    const r = await call(client, "estimate_costs", { proof_system: "plonk", public_inputs: 1 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("PLONK verifier gas has not been measured yet");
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
