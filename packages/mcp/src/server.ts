/** The circom-lens MCP server: deterministic constraint-cost tools over core. */
import { readFileSync } from "node:fs";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ServerConfig } from "./config.js";
import { registerPrompts } from "./prompts.js";
import { registerBreakdownTool } from "./tools/breakdown.js";
import { registerCompileTool } from "./tools/compile.js";
import { registerCostTool } from "./tools/cost.js";
import { registerDiffTool } from "./tools/diff.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer({ name: "circom-lens", version: pkg.version });
  registerCompileTool(server, config);
  registerBreakdownTool(server, config);
  registerDiffTool(server, config);
  registerCostTool(server);
  registerPrompts(server);
  return server;
}
