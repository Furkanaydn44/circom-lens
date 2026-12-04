/**
 * On-chain verifier gas estimates. Verifier gas depends on the proof system and
 * the number of public signals, not on the constraint count. The formulas come
 * from published benchmarks and are not yet validated against a deployed
 * verifier (planned: Foundry measurements); see docs/decisions.md.
 */
import { CircomLensError } from "../errors.js";

export type ProofSystem = "groth16" | "fflonk" | "plonk";

/** No measured formula exists for the requested proof system yet. */
export class UnsupportedEstimateError extends CircomLensError {
  override name = "UnsupportedEstimateError";
}

export interface GasEstimate {
  summary: string;
  proofSystem: ProofSystem;
  curve: "bn254";
  /** Public inputs plus public outputs (snarkjs counts both as public signals). */
  publicSignals: number;
  gas: { low: number; high: number };
  formula: string;
  assumptions: string[];
  confidence: "unvalidated";
  tips: string[];
}

interface Formula {
  text: string;
  range(n: number): { low: number; high: number };
}

const FORMULAS: Record<Exclude<ProofSystem, "plonk">, Formula> = {
  groth16: {
    text: "181k + 6k·n … 207k + 7.16k·n",
    range: (n) => ({ low: 181_000 + 6_000 * n, high: 207_000 + 7_160 * n }),
  },
  fflonk: {
    text: "200k + 0.9k·n",
    range: (n) => ({ low: 200_000 + 900 * n, high: 200_000 + 900 * n }),
  },
};

const ASSUMPTIONS = [
  "snarkjs-generated Solidity verifier on BN254 (EIP-196/197 precompiles, EIP-1108 prices)",
  "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
  "formula from published benchmarks; not yet validated against a deployed verifier",
];

function kilo(gas: number): string {
  return `${Math.round(gas / 1000)}k`;
}

function range({ low, high }: { low: number; high: number }): string {
  return low === high ? kilo(low) : `${kilo(low)}–${kilo(high)}`;
}

/** Estimate the gas of one on-chain proof verification. */
export function estimateVerifierGas(opts: {
  proofSystem: ProofSystem;
  publicSignals: number;
  curve?: "bn254";
}): GasEstimate {
  const n = opts.publicSignals;
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`publicSignals must be an integer >= 0, got ${n}`);
  if (opts.proofSystem === "plonk") {
    throw new UnsupportedEstimateError("PLONK verifier gas has not been measured yet; use groth16 or fflonk");
  }
  const formula = FORMULAS[opts.proofSystem];
  const gas = formula.range(n);
  const tips =
    n > 1
      ? [
          `Hashing the ${n} public signals into one inside the circuit would cut verifier gas to about ` +
            `${range(formula.range(1))}, at the cost of extra constraints for the hash.`,
        ]
      : [];
  const signals = `${n} public signal${n === 1 ? "" : "s"}`;
  return {
    summary: `${opts.proofSystem} verifier ≈ ${range(gas)} gas for ${signals} (unvalidated estimate)`,
    proofSystem: opts.proofSystem,
    curve: "bn254",
    publicSignals: n,
    gas,
    formula: formula.text,
    assumptions: [...ASSUMPTIONS],
    confidence: "unvalidated",
    tips,
  };
}
