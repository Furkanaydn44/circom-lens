import { execFile, spawn } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, test } from "vitest";

import { call } from "./helpers.js";

// Runs the built entry point (root `pretest` builds it).
const MAIN = join(import.meta.dirname, "..", "dist", "main.js");
const FIXTURES = await realpath(join(import.meta.dirname, "..", "..", "core", "test", "fixtures"));

const hasCircom = await promisify(execFile)("circom", ["--version"]).then(
  () => true,
  () => false,
);

function env(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("CIRCOM_LENS_")) out[k] = v;
  }
  return { ...out, ...extra };
}

test("the built entry point starts with a node shebang", async () => {
  expect((await readFile(MAIN, "utf8")).startsWith("#!/usr/bin/env node\n")).toBe(true);
});

describe.skipIf(!hasCircom)("stdio entry point", () => {
  test("serves the tools over stdio, rooted at the working directory", async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [MAIN], cwd: FIXTURES, env: env() });
    const client = new Client({ name: "circom-lens-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(4);
      const r = await call(client, "constraint_breakdown", { path: "circom/nested.circom" });
      expect(r.isError).toBeFalsy();
    } finally {
      await client.close();
    }
  });

  test("announces its root on stderr at startup", async () => {
    const child = spawn(process.execPath, [MAIN], { cwd: FIXTURES, env: env(), stdio: ["pipe", "pipe", "pipe"] });
    try {
      const line = await new Promise<string>((resolve, reject) => {
        let stderr = "";
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
          if (stderr.includes("\n")) resolve(stderr.split("\n")[0]!);
        });
        child.on("close", () => reject(new Error(`exited early: ${stderr}`)));
      });
      expect(line).toBe(`circom-lens-mcp: root ${FIXTURES}`);
    } finally {
      child.kill();
    }
  });

  test("a bad environment exits 1 with a one-line message", async () => {
    const child = spawn(process.execPath, [MAIN], {
      cwd: FIXTURES,
      env: env({ CIRCOM_LENS_TIMEOUT_MS: "abc" }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(code).toBe(1);
    expect(stderr).toContain("circom-lens-mcp: CIRCOM_LENS_TIMEOUT_MS");
  });
});
