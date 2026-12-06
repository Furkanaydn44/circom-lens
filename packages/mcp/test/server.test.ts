import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, test } from "vitest";

import { call, connect, text } from "./helpers.js";

const FIXTURES = await realpath(join(import.meta.dirname, "..", "..", "core", "test", "fixtures"));
const config = { root: FIXTURES, timeoutMs: 120_000, env: process.env };

describe("server", () => {
  test("lists the tools", async () => {
    const client = await connect(config);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["estimate_costs"]);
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
