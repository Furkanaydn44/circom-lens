import { compileReport } from "@circom-lens/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ServerConfig } from "../config.js";
import { guardCircuit } from "../paths.js";
import { guarded, ok } from "../result.js";
import { circuitInput } from "./inputs.js";

export function registerCompileTool(server: McpServer, config: ServerConfig): void {
  server.registerTool(
    "compile_circuit",
    {
      title: "Compile a Circom circuit",
      description:
        "Compile a Circom circuit and return totals (constraints, non-linear, wires, public/private signals) " +
        "or circom's errors with file:line. Defaults to --O0.",
      inputSchema: circuitInput,
    },
    guarded(async ({ path, optimization, include_dirs }) => {
      const { source, includeDirs } = await guardCircuit(config, path, include_dirs);
      return ok(await compileReport({ source, optimization, includeDirs, timeoutMs: config.timeoutMs, env: config.env }));
    }),
  );
}
