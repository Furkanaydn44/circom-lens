import { describe, expect, test } from "vitest";

import { UnsupportedEstimateError, estimateVerifierGas } from "../src/index.js";

describe("estimateVerifierGas", () => {
  test("groth16 gives a range from the two published formulas", () => {
    const e = estimateVerifierGas({ proofSystem: "groth16", publicSignals: 3 });
    expect(e.gas).toEqual({ low: 199_000, high: 228_480 });
    expect(e).toMatchObject({ proofSystem: "groth16", curve: "bn254", publicSignals: 3, confidence: "unvalidated" });
    expect(e.formula).toBe("181k + 6k·n … 207k + 7.16k·n");
    expect(e.summary).toBe("groth16 verifier ≈ 199k–228k gas for 3 public signals (unvalidated estimate)");
  });

  test("fflonk gives a single value", () => {
    const e = estimateVerifierGas({ proofSystem: "fflonk", publicSignals: 0 });
    expect(e.gas).toEqual({ low: 200_000, high: 200_000 });
    expect(e.formula).toBe("200k + 0.9k·n");
    expect(e.summary).toBe("fflonk verifier ≈ 200k gas for 0 public signals (unvalidated estimate)");
  });

  test("plonk is rejected until it is measured", () => {
    expect(() => estimateVerifierGas({ proofSystem: "plonk", publicSignals: 1 })).toThrow(UnsupportedEstimateError);
    expect(() => estimateVerifierGas({ proofSystem: "plonk", publicSignals: 1 })).toThrow(
      "PLONK verifier gas has not been measured yet; use groth16 or fflonk",
    );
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
      "Hashing the 4 public signals into one inside the circuit would cut verifier gas to about 187k–214k, " +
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
