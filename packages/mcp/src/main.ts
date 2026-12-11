#!/usr/bin/env node
/** stdio entry point: `npx -y circom-lens-mcp`. stdout carries the protocol, so diagnostics go to stderr. */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { ConfigError, readConfig } from "./config.js";
import { createServer } from "./server.js";

let config: Awaited<ReturnType<typeof readConfig>>;
try {
  config = await readConfig(process.env, process.cwd());
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  process.stderr.write(`circom-lens-mcp: ${err.message}\n`);
  process.exit(1);
}
process.stderr.write(`circom-lens-mcp: root ${config.root}\n`);
await createServer(config).connect(new StdioServerTransport());
