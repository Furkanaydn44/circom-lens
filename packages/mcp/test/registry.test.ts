import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

test("server.json matches the npm package it lists", () => {
  const server = readJson("server.json");
  const pkg = readJson("packages/mcp/package.json");
  expect(server.name).toBe("io.github.Furkanaydn44/circom-lens");
  expect(pkg.mcpName).toBe(server.name);
  expect(server.version).toBe(pkg.version);
  expect(server.description.length).toBeLessThanOrEqual(100);
  expect(server.packages).toEqual([
    expect.objectContaining({ registryType: "npm", identifier: "circom-lens-mcp", version: pkg.version, transport: { type: "stdio" } }),
  ]);
});
