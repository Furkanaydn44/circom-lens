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
  deployedBytes: number;
}
interface Results {
  tools: { snarkjs: string; solc: string; optimizerRuns: number; evm: string };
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

  test("ranges stay tight: at most 6k wide", () => {
    for (const system of SYSTEMS) {
      const { gas } = estimateVerifierGas({ proofSystem: system, publicSignals: 8 });
      expect(gas.high - gas.low).toBeLessThanOrEqual(6_000);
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

  test("groth16 at 3 public signals; a range that rounds to one value prints once", () => {
    const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 3 });
    expect(e).toMatchObject({ proofSystem: "groth16", curve: "bn254", publicSignals: 3, confidence: "measured" });
    expect(e.gas).toEqual({ low: 206_940, high: 207_140 });
    expect(e.formula).toBe("186.8k + 6.75k·n (±0.1k)");
    expect(e.summary).toBe("groth16 verifier ≈ 207k gas for 3 public signals (measured, snarkjs 0.7.6)");
  });

  test("counts outside 1–32 are labelled extrapolated, in the summary and in confidence", () => {
    for (const n of [0, 33, 500]) {
      const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: n });
      expect(e.confidence).toBe("extrapolated");
      expect(e.summary).toMatch(/\(extrapolated from measurements at 1–32 public signals, snarkjs 0\.7\.6\)$/);
    }
    for (const n of [1, 32]) {
      expect(estimateVerifierGas({ proofSystem: "groth16", publicSignals: n }).confidence).toBe("measured");
    }
  });

  test("the contract size limit matches the measured bytecode sizes", () => {
    const LIMIT = 24_576;
    for (const system of SYSTEMS) {
      const pts = results.points.filter((p) => p.system === system);
      const xs = pts.map((p) => p.publicSignals);
      const ys = pts.map((p) => p.deployedBytes);
      const mx = xs.reduce((a, b) => a + b) / xs.length;
      const my = ys.reduce((a, b) => a + b) / ys.length;
      const slope =
        xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
      const max = Math.floor((LIMIT - (my - slope * mx)) / slope);
      expect(estimateVerifierGas({ proofSystem: system, publicSignals: max }).fitsContractSizeLimit, system).toBe(true);
      expect(estimateVerifierGas({ proofSystem: system, publicSignals: max + 1 }).fitsContractSizeLimit, system).toBe(false);
    }
  });

  test("warns when the verifier would exceed the contract size limit", () => {
    expect(estimateVerifierGas({ proofSystem: "fflonk", publicSignals: 38 }).tips).toEqual([
      "Hashing the 38 public signals into one inside the circuit would cut verifier gas to about 187k, " +
        "at the cost of extra constraints for the hash.",
    ]);
    const e = estimateVerifierGas({ proofSystem: "fflonk", publicSignals: 39 });
    expect(e.fitsContractSizeLimit).toBe(false);
    expect(e.tips).toContain(
      "A snarkjs fflonk verifier for 39 public signals is larger than the 24,576-byte contract size limit " +
        "(EIP-170, reached at about 38); it cannot be deployed as generated.",
    );
  });

  test("assumptions name the tools, the metric, the measured range and the size control", () => {
    const e = estimateVerifierGas({ proofSystem: "plonk", publicSignals: 4 });
    const { snarkjs, solc, optimizerRuns, evm } = results.tools;
    expect(e.assumptions).toEqual([
      `snarkjs ${snarkjs} Solidity verifier, solc ${solc} (optimizer, ${optimizerRuns} runs), EVM ${evm}; ` +
        "BN254 precompiles at EIP-1108 prices",
      results.metric,
      "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
      "measured for 1–32 public signals; other counts extrapolate the linear fit",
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
      "Hashing the 4 public signals into one inside the circuit would cut verifier gas to about 193k–194k, " +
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
