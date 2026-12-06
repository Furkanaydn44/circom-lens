/**
 * On-chain verifier gas estimates. Verifier gas depends on the proof system and
 * the number of public signals, not on the constraint count. The formulas are
 * linear fits to snarkjs verifiers measured in Foundry (bench/gas/results.json,
 * produced by bench/gas/measure.mjs); test/cost.test.ts checks that every
 * measured proof falls inside the returned range. See docs/gas.md.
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
  confidence: "measured";
  /** What the formula was fitted to. */
  measured: { snarkjs: string; publicSignals: { min: number; max: number } };
  tips: string[];
}

/** Fitted to bench/gas/results.json: least squares over every sample, then the largest miss as tolerance. */
interface Formula {
  base: number;
  perSignal: number;
  tolerance: number;
}

const FORMULAS: Record<ProofSystem, Formula> = {
  groth16: { base: 184_280, perSignal: 6_740, tolerance: 200 },
  plonk: { base: 262_130, perSignal: 900, tolerance: 2_100 },
  fflonk: { base: 183_490, perSignal: 840, tolerance: 300 },
};

const MEASURED = { snarkjs: "0.7.6", solc: "0.8.30", evm: "prague", publicSignals: { min: 1, max: 32 } };

const ASSUMPTIONS = [
  `snarkjs ${MEASURED.snarkjs} Solidity verifier, solc ${MEASURED.solc}, EVM ${MEASURED.evm}; BN254 precompiles at EIP-1108 prices`,
  "gas of an external call to verifyProof from a contract (call overhead included; transaction base cost and outer calldata excluded)",
  "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
  `measured for ${MEASURED.publicSignals.min}–${MEASURED.publicSignals.max} public signals; larger counts extrapolate the linear fit`,
  "the range covers every measured proof, including a control circuit with 1000 extra constraints",
];

function gasRange(f: Formula, n: number): { low: number; high: number } {
  const center = f.base + f.perSignal * n;
  return { low: center - f.tolerance, high: center + f.tolerance };
}

function formulaText(f: Formula): string {
  return `${(f.base / 1000).toFixed(1)}k + ${(f.perSignal / 1000).toFixed(2)}k·n (±${(f.tolerance / 1000).toFixed(1)}k)`;
}

function kilo(gas: number): string {
  return `${Math.round(gas / 1000)}k`;
}

function range({ low, high }: { low: number; high: number }): string {
  return kilo(low) === kilo(high) ? kilo(low) : `${kilo(low)}–${kilo(high)}`;
}

/** Estimate the gas of one on-chain proof verification. */
export function estimateVerifierGas(opts: {
  proofSystem: ProofSystem;
  publicSignals: number;
  curve?: "bn254";
}): GasEstimate {
  const n = opts.publicSignals;
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`publicSignals must be an integer >= 0, got ${n}`);
  const formula = FORMULAS[opts.proofSystem];
  const gas = gasRange(formula, n);
  const tips =
    n > 1
      ? [
          `Hashing the ${n} public signals into one inside the circuit would cut verifier gas to about ` +
            `${range(gasRange(formula, 1))}, at the cost of extra constraints for the hash.`,
        ]
      : [];
  const signals = `${n} public signal${n === 1 ? "" : "s"}`;
  return {
    summary: `${opts.proofSystem} verifier ≈ ${range(gas)} gas for ${signals} (measured, snarkjs ${MEASURED.snarkjs})`,
    proofSystem: opts.proofSystem,
    curve: "bn254",
    publicSignals: n,
    gas,
    formula: formulaText(formula),
    assumptions: [...ASSUMPTIONS],
    confidence: "measured",
    measured: { snarkjs: MEASURED.snarkjs, publicSignals: { ...MEASURED.publicSignals } },
    tips,
  };
}
