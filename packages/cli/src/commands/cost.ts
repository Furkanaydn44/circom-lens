import { compileCircuit, estimateVerifierGas, type ProofSystem, parseR1cs } from "@circom-lens/core";

import {
  type Command,
  integerOption,
  OPTIMIZATION_HELP,
  OPTIMIZATION_OPTIONS,
  optimizationOf,
  parse,
  printJson,
  UsageError,
} from "../args.js";
import { formatCost } from "../format.js";

const USAGE = `Usage:
  circom-lens cost --system <groth16|fflonk|plonk> --public-inputs N [options]
  circom-lens cost <file.circom> --system <groth16|fflonk|plonk> [options]

Estimates on-chain verifier gas. It depends on the proof system and the number
of public signals (public inputs + outputs), not on the constraint count.

Options:
  --system NAME        proof system: groth16, fflonk or plonk (required)
  --public-inputs N    number of public signals (0–10000); or pass a circuit to count them
${OPTIMIZATION_HELP}
  -l, --include DIR    add an include path for circom (repeatable)
  --json               print the result as JSON
  -h, --help           show this help
`;

const SYSTEMS: readonly ProofSystem[] = ["groth16", "fflonk", "plonk"];

export const cost: Command = {
  usage: USAGE,
  async run(argv, io) {
    const { values, positionals } = parse(argv, {
      ...OPTIMIZATION_OPTIONS,
      system: { type: "string" },
      "public-inputs": { type: "string" },
      include: { type: "string", short: "l", multiple: true },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    });
    if (values.help) {
      io.stdout(USAGE);
      return 0;
    }
    const system = values.system;
    if (system === undefined) throw new UsageError("missing --system");
    if (!(SYSTEMS as readonly string[]).includes(system)) {
      throw new UsageError(`--system must be one of ${SYSTEMS.join(", ")}, got "${system}"`);
    }
    const [source, ...extra] = positionals;
    if (extra.length > 0) throw new UsageError(`unexpected argument "${extra[0]}"`);
    const given = integerOption("public-inputs", values["public-inputs"], 0);
    if (given !== undefined && given > 10_000) {
      throw new UsageError("--public-inputs must be <= 10000, matching the estimate_costs MCP tool");
    }
    if (source !== undefined && given !== undefined) {
      throw new UsageError("pass either --public-inputs N or a <file.circom>, not both");
    }
    if (source === undefined && given === undefined) {
      throw new UsageError("missing --public-inputs N or <file.circom>");
    }
    const optimization = optimizationOf(values);

    let publicSignals = given;
    if (publicSignals === undefined) {
      const compiled = await compileCircuit({
        source: source!,
        optimization,
        includeDirs: values.include ?? [],
        env: io.env,
      });
      const { header } = parseR1cs(compiled.r1cs);
      publicSignals = header.nPubOut + header.nPubIn;
    }
    const estimate = estimateVerifierGas({ proofSystem: system as ProofSystem, publicSignals });
    if (values.json) printJson(io, estimate);
    else io.stdout(formatCost(estimate));
    return 0;
  },
};
