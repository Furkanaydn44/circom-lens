import { estimateVerifierGas } from "@circom-lens/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { guarded, ok } from "../result.js";

export function registerCostTool(server: McpServer): void {
  server.registerTool(
    "estimate_costs",
    {
      title: "Estimate verifier gas",
      description:
        "Estimate on-chain verifier gas for a proof system and a number of public signals. " +
        "Verifier gas does not depend on the constraint count.",
      inputSchema: {
        proof_system: z.enum(["groth16", "fflonk", "plonk"]),
        public_inputs: z
          .number()
          .int()
          .min(0)
          .max(10_000)
          .describe("public signals: public inputs + public outputs"),
        curve: z.literal("bn254").optional(),
      },
    },
    guarded(async ({ proof_system, public_inputs }) =>
      ok(estimateVerifierGas({ proofSystem: proof_system, publicSignals: public_inputs })),
    ),
  );
}
