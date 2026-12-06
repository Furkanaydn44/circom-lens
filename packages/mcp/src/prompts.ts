/** Workflow prompts: they tell the agent which circom-lens tools to call, in what order. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GetPromptResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

function userMessage(text: string): GetPromptResult {
  return { messages: [{ role: "user", content: { type: "text", text } }] };
}

export function optimizeCircuitText(path: string): string {
  return [
    `Optimize the constraint cost of the Circom circuit at ${path}, using the circom-lens tools.`,
    `1. Call constraint_breakdown on it twice: group_by "instance", and group_by "template" with sort_by "self" (where constraints are generated, not which wrappers contain them). Non-linear constraints are the metric that matters most.`,
    `2. Pick the one or two largest contributors and explain why they cost what they do.`,
    `3. Propose a concrete change that keeps the circuit's behaviour (same constraints on the same signals), then make it.`,
    `4. Call diff_circuits with after_path ${path} and git_ref "HEAD" (or a saved copy as before_path) to confirm the change lowered the non-linear count.`,
    `5. Report before/after numbers. Attribution is heuristic, and a lower count must not come from removing a constraint the circuit needs for soundness.`,
  ].join("\n");
}

export function reviewCircuitCostText(path: string, proofSystem: "groth16" | "fflonk"): string {
  return [
    `Review the cost of the Circom circuit at ${path} with the circom-lens tools.`,
    `1. Call compile_circuit, then constraint_breakdown (group_by "template").`,
    `2. Call estimate_costs with proof_system "${proofSystem}" and public_inputs = public inputs + public outputs from the compile totals.`,
    `3. Summarize: total and non-linear constraints, the top templates, and the verifier gas range. Proving cost follows the constraint count, while verifier gas depends on the proof system and the number of public signals, not on constraints.`,
  ].join("\n");
}

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "optimize-circuit",
    {
      title: "Optimize a circuit's constraint cost",
      description: "Breakdown → propose a change → diff → verify, for one Circom circuit.",
      argsSchema: { path: z.string().min(1).describe("circuit file, relative to the server's root") },
    },
    ({ path }) => userMessage(optimizeCircuitText(path)),
  );
  server.registerPrompt(
    "review-circuit-cost",
    {
      title: "Review a circuit's cost",
      description: "Compile, rank templates by constraints, and estimate verifier gas for one Circom circuit.",
      argsSchema: {
        path: z.string().min(1).describe("circuit file, relative to the server's root"),
        proof_system: z.enum(["groth16", "fflonk"]).optional().describe("default groth16"),
      },
    },
    ({ path, proof_system }) => userMessage(reviewCircuitCostText(path, proof_system ?? "groth16")),
  );
}
