import { analyzeCircuit, constraintBreakdown, templateBreakdown } from "@circom-lens/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { ServerConfig } from "../config.js";
import { guardCircuit } from "../paths.js";
import { guarded, ok } from "../result.js";
import { ArgumentError, circuitInput, viewInput } from "./inputs.js";

export function registerBreakdownTool(server: McpServer, config: ServerConfig): void {
  server.registerTool(
    "constraint_breakdown",
    {
      title: "Constraint breakdown",
      description:
        "Rank where a Circom circuit's constraints come from, per component instance or per template, " +
        "with self and cumulative counts. Non-linear constraints are the headline metric; attribution is " +
        "heuristic and most faithful at O0 (the default).",
      inputSchema: {
        ...circuitInput,
        ...viewInput,
        sort_by: z
          .enum(["cumulative", "self"])
          .default("cumulative")
          .describe("template mode: rank by a template's own constraints instead of including its subcomponents"),
      },
    },
    guarded(async ({ path, optimization, include_dirs, top_n, max_depth, group_by, sort_by }) => {
      if (sort_by === "self" && group_by !== "template") {
        throw new ArgumentError('sort_by "self" needs group_by "template"');
      }
      const { source, includeDirs } = await guardCircuit(config, path, include_dirs);
      const analysis = await analyzeCircuit({
        source,
        optimization,
        includeDirs,
        timeoutMs: config.timeoutMs,
        env: config.env,
      });
      if (group_by === "template") return ok(templateBreakdown(analysis, { topN: top_n, sort: sort_by }));
      return ok(constraintBreakdown(analysis, { topN: top_n, maxDepth: max_depth }));
    }),
  );
}
