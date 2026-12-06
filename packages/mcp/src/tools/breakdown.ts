import { analyzeCircuit, constraintBreakdown, templateBreakdown } from "@circom-lens/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ServerConfig } from "../config.js";
import { guardCircuit } from "../paths.js";
import { guarded, ok } from "../result.js";
import { circuitInput, viewInput } from "./inputs.js";

export function registerBreakdownTool(server: McpServer, config: ServerConfig): void {
  server.registerTool(
    "constraint_breakdown",
    {
      title: "Constraint breakdown",
      description:
        "Rank where a Circom circuit's constraints come from, per component instance or per template, " +
        "with self and cumulative counts. Non-linear constraints are the headline metric; attribution is " +
        "heuristic and most faithful at O0 (the default).",
      inputSchema: { ...circuitInput, ...viewInput },
    },
    guarded(async ({ path, optimization, include_dirs, top_n, max_depth, group_by }) => {
      const { source, includeDirs } = await guardCircuit(config, path, include_dirs);
      const analysis = await analyzeCircuit({
        source,
        optimization,
        includeDirs,
        timeoutMs: config.timeoutMs,
        env: config.env,
      });
      if (group_by === "template") return ok(templateBreakdown(analysis, { topN: top_n }));
      return ok(constraintBreakdown(analysis, { topN: top_n, maxDepth: max_depth }));
    }),
  );
}
