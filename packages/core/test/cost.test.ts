import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { estimateVerifierGas, type ProofSystem } from "../src/index.js";

interface Point {
  system: ProofSystem;
  publicSignals: number;
  constraints: number;
  gas: { min: number; max: number };
  samples: number[];
}
interface Results {
  tools: { snarkjs: string; solc: string; evm: string };
  metric: string;
  points: Point[];
  sizeCheck: { points: Point[] };
}

/** The committed measurements from bench/gas/measure.mjs. */
const results = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "..", "bench", "gas", "results.json"), "utf8"),
) as Results;
const SYSTEMS: ProofSystem[] = ["groth16", "plonk", "fflonk"];

describe("estimateVerifierGas", () => {
  test("every system's range contains every measured proof", () => {
    for (const p of [...results.points, ...results.sizeCheck.points]) {
      const { gas } = estimateVerifierGas({ proofSystem: p.system, publicSignals: p.publicSignals });
      for (const sample of p.samples) {
        expect(sample, `${p.system} n=${p.publicSignals} (${p.constraints} constraints)`).toBeGreaterThanOrEqual(gas.low);
        expect(sample, `${p.system} n=${p.publicSignals} (${p.constraints} constraints)`).toBeLessThanOrEqual(gas.high);
      }
    }
  });

  test("ranges stay tight: at most 5k wide", () => {
    for (const system of SYSTEMS) {
      const { gas } = estimateVerifierGas({ proofSystem: system, publicSignals: 8 });
      expect(gas.high - gas.low).toBeLessThanOrEqual(5_000);
    }
  });

  test("all three systems are measured, plonk included", () => {
    for (const system of SYSTEMS) {
      const e = estimateVerifierGas({ proofSystem: system, publicSignals: 2 });
      expect(e.confidence).toBe("measured");
      expect(e.formula).toMatch(/^\d+\.\dk \+ \d+\.\d\dk·n \(±\d+\.\dk\)$/);
      expect(e.measured).toEqual({ snarkjs: results.tools.snarkjs, publicSignals: { min: 1, max: 32 } });
    }
  });

  test("groth16 at 3 public signals", () => {
    const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 3 });
    expect(e).toMatchObject({ proofSystem: "groth16", curve: "bn254", publicSignals: 3 });
    expect(e.gas).toEqual({ low: 204_300, high: 204_700 });
    expect(e.formula).toBe("184.3k + 6.74k·n (±0.2k)");
    expect(e.summary).toBe("groth16 verifier ≈ 204k–205k gas for 3 public signals (measured, snarkjs 0.7.6)");
  });

  test("a range that rounds to one value prints once", () => {
    const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 1 });
    expect(e.gas).toEqual({ low: 190_820, high: 191_220 });
    expect(e.summary).toBe("groth16 verifier ≈ 191k gas for 1 public signal (measured, snarkjs 0.7.6)");
  });

  test("assumptions name the tools, the metric, the measured range and the size control", () => {
    const e = estimateVerifierGas({ proofSystem: "plonk", publicSignals: 4 });
    const { snarkjs, solc, evm } = results.tools;
    expect(e.assumptions).toEqual([
      `snarkjs ${snarkjs} Solidity verifier, solc ${solc}, EVM ${evm}; BN254 precompiles at EIP-1108 prices`,
      results.metric,
      "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
      "measured for 1–32 public signals; larger counts extrapolate the linear fit",
      "the range covers every measured proof, including a control circuit with 1000 extra constraints",
    ]);
  });

  test("a non-integer or negative signal count is a RangeError", () => {
    expect(() => estimateVerifierGas({ proofSystem: "groth16", publicSignals: 1.5 })).toThrow(RangeError);
    expect(() => estimateVerifierGas({ proofSystem: "groth16", publicSignals: -1 })).toThrow(RangeError);
  });

  test("suggests hashing public signals only when there is more than one", () => {
    const one = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 1 });
    expect(one.tips).toEqual([]);
    expect(one.summary).toContain("for 1 public signal (");
    const four = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 4 });
    expect(four.tips).toEqual([
      "Hashing the 4 public signals into one inside the circuit would cut verifier gas to about 191k, " +
        "at the cost of extra constraints for the hash.",
    ]);
  });

  test("never ties gas to the constraint count except to say it does not depend on it", () => {
    const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 4 });
    const texts = [e.summary, e.formula, ...e.assumptions, ...e.tips];
    const mentions = texts.filter((t) => /constraint count/.test(t));
    expect(mentions).toEqual([
      "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
    ]);
  });
});
