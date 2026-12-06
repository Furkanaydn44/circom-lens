/** The circom-lens MCP server: deterministic constraint-cost tools over core. */
import { readFileSync } from "node:fs";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ServerConfig } from "./config.js";
import { registerCostTool } from "./tools/cost.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer({ name: "circom-lens", version: pkg.version });
  void config;
  registerCostTool(server);
  return server;
}
