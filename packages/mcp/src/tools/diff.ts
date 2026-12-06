import { CircomLensError, compareCircuits, type CompareOptions } from "@circom-lens/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { ServerConfig } from "../config.js";
import { guardCircuit, guardMaterialized } from "../paths.js";
import { guarded, ok } from "../result.js";
import { circuitInput, viewInput } from "./inputs.js";

/** The arguments are individually valid but do not fit together. */
export class ArgumentError extends CircomLensError {
  override name = "ArgumentError";
}

const { path: _path, ...shared } = circuitInput;

export function registerDiffTool(server: McpServer, config: ServerConfig): void {
  server.registerTool(
    "diff_circuits",
    {
      title: "Diff circuits",
      description:
        "Compare constraint counts between two Circom circuits, or between a circuit and its version at a git ref " +
        "(branch, tag, commit). Returns total deltas and the components or templates that changed, ranked by " +
        "non-linear delta.",
      inputSchema: {
        after_path: z.string().min(1).describe("the new circuit, relative to the server's root"),
        before_path: z.string().min(1).optional().describe("the old circuit; give this or git_ref"),
        git_ref: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("compare after_path with its committed version at this ref; give this or before_path"),
        ...shared,
        ...viewInput,
      },
    },
    guarded(async ({ after_path, before_path, git_ref, optimization, include_dirs, top_n, max_depth, group_by }) => {
      if ((before_path === undefined) === (git_ref === undefined)) {
        throw new ArgumentError("pass exactly one of before_path or git_ref");
      }
      const after = await guardCircuit(config, after_path, include_dirs);
      const common = {
        after: after.source,
        optimization,
        includeDirs: after.includeDirs,
        env: config.env,
        timeoutMs: config.timeoutMs,
        topN: top_n,
        maxDepth: max_depth,
        groupBy: group_by,
      };
      // With git_ref, the materialized "before" tree is guarded like the working copy before circom runs.
      const opts: CompareOptions =
        git_ref === undefined
          ? { ...common, before: (await guardCircuit(config, before_path!, include_dirs)).source }
          : { ...common, gitRef: git_ref, checkBefore: (old) => guardMaterialized(config, after_path, old) };
      return ok(await compareCircuits(opts));
    }),
  );
}
