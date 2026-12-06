# Verifier gas

`circom-lens cost` and the MCP tool `estimate_costs` estimate how much gas an on-chain verifier uses for one proof. The estimate comes from formulas fitted to measurements of real snarkjs-generated verifiers. It is not a quote for your contract.

Verifier gas depends on the proof system and on the number of public signals (public inputs plus public outputs), **not** on the constraint count. Constraints affect proving time and memory instead. If you hash many public inputs into one inside the circuit, verifier gas drops to roughly the n = 1 value, and the hash costs you some extra constraints.

## What was measured

| | |
|---|---|
| Verifiers | snarkjs 0.7.6, `zkey export solidityverifier` |
| Compiler and EVM | solc 0.8.30, optimizer on (200 runs), EVM `prague`; BN254 precompiles at EIP-1108 prices |
| Runner | Foundry (forge 1.5.1) |
| Metric | gas of an external call to `verifyProof` from a contract |
| Samples | 5 proofs per point |

The metric includes the call itself and its ABI encoding, which add about 2.4k gas on top of the verifier's own execution. It does **not** include the 21k base cost of the transaction or the transaction's calldata. Those depend on how your contract is called.

Measured gas, from [`bench/gas/results.json`](../bench/gas/results.json):

| public signals | Groth16 | PLONK | FFLONK |
|---:|---:|---:|---:|
| 1 | 190977 | 262374–263414 | 184220 |
| 2 | 197772 | 262287–263951 | 185150 |
| 4 | 211313 | 263697–266291 | 186853 |
| 8 | 238206 | 269889–271345 | 190273 |
| 16 | 292158 | 275017–278247 | 196925 |
| 32 | 400062 | 288870–292504 | 210192 |

PLONK shows a range because its verifier inverts field elements with a loop whose length depends on the proof, so the same circuit costs a few thousand gas more or less from one proof to the next. Groth16 and FFLONK verifiers cost exactly the same for every proof.

**Size control.** The same circuit was also measured at n = 1 with 1000 extra constraints. Groth16 did not change (190977). PLONK stayed inside its proof-to-proof spread (261691–264187). FFLONK rose by 328 gas (184548), because its verifier does a little more work for a larger evaluation domain. Next to the per-signal cost and the call itself this is small, and the fitted ranges include it.

## Formulas

A least-squares line through every sample, with n = public signals. The ± is the largest miss over all samples, size control included, rounded up to 100 gas:

| system | formula |
|---|---|
| Groth16 | 184.3k + 6.74k·n (±0.2k) |
| PLONK | 262.1k + 0.90k·n (±2.1k) |
| FFLONK | 183.5k + 0.84k·n (±0.3k) |

Above 32 public signals the line is extrapolated. Groth16's cost is very close to linear (about 6.74k per signal, mostly one `ecMul` and one `ecAdd` precompile call per public signal), so the extrapolation is reasonable. Even so, it has not been measured.

## Re-running

```bash
node bench/gas/measure.mjs
```

You need circom, snarkjs 0.7.6 and Foundry; see [bench/gas/README.md](../bench/gas/README.md). The script rewrites `results.json`. `packages/core/test/cost.test.ts` then fails if any measured proof falls outside the range the formulas return. Refit the constants in `packages/core/src/cost/index.ts` when that happens.
