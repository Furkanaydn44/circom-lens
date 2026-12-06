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
  /** "extrapolated" outside the measured range of public signal counts. */
  confidence: "measured" | "extrapolated";
  /** Whether the snarkjs verifier for this many public signals fits the EIP-170 contract size limit. */
  fitsContractSizeLimit: boolean;
  /** What the formula was fitted to. */
  measured: { snarkjs: string; publicSignals: { min: number; max: number } };
  tips: string[];
}

/** Fitted to bench/gas/results.json: least squares over every sample, then the largest miss as tolerance. */
interface Formula {
  base: number;
  perSignal: number;
  tolerance: number;
  /**
   * Largest public signal count whose verifier fits the 24,576-byte EIP-170
   * limit, from a linear fit of the measured deployed bytecode sizes.
   */
  maxDeployableSignals: number;
}

const FORMULAS: Record<ProofSystem, Formula> = {
  groth16: { base: 186_790, perSignal: 6_750, tolerance: 100, maxDeployableSignals: 246 },
  plonk: { base: 264_290, perSignal: 940, tolerance: 2_600, maxDeployableSignals: 93 },
  fflonk: { base: 186_090, perSignal: 840, tolerance: 300, maxDeployableSignals: 38 },
};

const MEASURED = {
  snarkjs: "0.7.6",
  solc: "0.8.30",
  optimizerRuns: 200,
  evm: "prague",
  publicSignals: { min: 1, max: 32 },
};

const ASSUMPTIONS = [
  `snarkjs ${MEASURED.snarkjs} Solidity verifier, solc ${MEASURED.solc} (optimizer, ${MEASURED.optimizerRuns} runs), ` +
    `EVM ${MEASURED.evm}; BN254 precompiles at EIP-1108 prices`,
  "gas of a contract's external call to an already deployed verifier's verifyProof " +
    "(cold account access and call overhead included; transaction base cost and outer calldata excluded)",
  "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
  `measured for ${MEASURED.publicSignals.min}–${MEASURED.publicSignals.max} public signals; other counts extrapolate the linear fit`,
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
  const fitsContractSizeLimit = n <= formula.maxDeployableSignals;
  const tips: string[] = [];
  if (n > 1) {
    tips.push(
      `Hashing the ${n} public signals into one inside the circuit would cut verifier gas to about ` +
        `${range(gasRange(formula, 1))}, at the cost of extra constraints for the hash.`,
    );
  }
  if (!fitsContractSizeLimit) {
    tips.push(
      `A snarkjs ${opts.proofSystem} verifier for ${n} public signals is larger than the 24,576-byte contract size limit ` +
        `(EIP-170, reached at about ${formula.maxDeployableSignals}); it cannot be deployed as generated.`,
    );
  }
  const signals = `${n} public signal${n === 1 ? "" : "s"}`;
  const { min, max } = MEASURED.publicSignals;
  const measured = n >= min && n <= max;
  const label = measured
    ? `measured, snarkjs ${MEASURED.snarkjs}`
    : `extrapolated from measurements at ${min}–${max} public signals, snarkjs ${MEASURED.snarkjs}`;
  return {
    summary: `${opts.proofSystem} verifier ≈ ${range(gas)} gas for ${signals} (${label})`,
    proofSystem: opts.proofSystem,
    curve: "bn254",
    publicSignals: n,
    gas,
    formula: formulaText(formula),
    assumptions: [...ASSUMPTIONS],
    confidence: measured ? "measured" : "extrapolated",
    fitsContractSizeLimit,
    measured: { snarkjs: MEASURED.snarkjs, publicSignals: { ...MEASURED.publicSignals } },
    tips,
  };
}
