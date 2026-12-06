# Verifier gas

`circom-lens cost` and the MCP tool `estimate_costs` estimate how much gas an on-chain verifier uses for one proof. The estimate comes from formulas fitted to measurements of real snarkjs-generated verifiers. It is not a quote for your contract.

Verifier gas depends on the proof system and on the number of public signals (public inputs plus public outputs), **not** on the constraint count. Constraints affect proving time and memory instead. If you hash many public inputs into one inside the circuit, verifier gas drops to roughly the n = 1 value, and the hash costs you some extra constraints.

## What was measured

| | |
|---|---|
| Verifiers | snarkjs 0.7.6, `zkey export solidityverifier` |
| Compiler and EVM | solc 0.8.30, optimizer on (200 runs), EVM `prague`; BN254 precompiles at EIP-1108 prices |
| Runner | Foundry (forge 1.5.1) |
| Metric | gas of a contract's external call to an already deployed verifier's `verifyProof` |
| Samples | 5 proofs per point |

The metric includes the call itself, its ABI encoding and the first (cold) access to the verifier's address (EIP-2929). Together these add about 4.9k gas on top of the verifier's own execution. The verifier is deployed before the measured call, as it is on chain. The metric does **not** include the 21k base cost of the transaction or the transaction's calldata. Those depend on how your contract is called.

Measured gas, from [`bench/gas/results.json`](../bench/gas/results.json):

| public signals | Groth16 | PLONK | FFLONK |
|---:|---:|---:|---:|
| 1 | 193486 | 263313–265907 | 186823 |
| 2 | 200316 | 266255–268751 | 187760 |
| 4 | 213840 | 266528–268706 | 189476 |
| 8 | 240758 | 270042–272856 | 192922 |
| 16 | 294761 | 277927–280325 | 199627 |
| 32 | 402770 | 293442–296146 | 213002 |

PLONK shows a range because its verifier inverts field elements with a loop whose length depends on the proof, so the same circuit costs a few thousand gas more or less from one proof to the next. Groth16 and FFLONK verifiers cost exactly the same for every proof.

**Size control.** The same circuit was also measured at n = 1 with 1000 extra constraints. Groth16 did not change (193486). PLONK stayed inside its proof-to-proof spread (265542–267304). FFLONK rose by 328 gas (187151), because its verifier does a little more work for a larger evaluation domain. Next to the per-signal cost and the call itself this is small, and the fitted ranges include it.

## Formulas

A least-squares line through every sample, with n = public signals. The ± is the largest miss over all samples, size control included, rounded up to 100 gas:

| system | formula |
|---|---|
| Groth16 | 186.8k + 6.75k·n (±0.1k) |
| PLONK | 264.3k + 0.94k·n (±2.6k) |
| FFLONK | 186.1k + 0.84k·n (±0.3k) |

Outside 1–32 public signals the line is extrapolated, and results there say `confidence: "extrapolated"`. Groth16's cost is very close to linear (about 6.75k per signal, mostly one `ecMul` and one `ecAdd` precompile call per public signal), so the extrapolation is reasonable. Even so, it has not been measured.

## Contract size

The generated verifiers grow with the number of public signals. Deployed bytecode measured at 1 and 32 public signals:

| | Groth16 | PLONK | FFLONK |
|---|---:|---:|---:|
| 1 public signal | 1352 B | 5163 B | 13658 B |
| 32 public signals | 4283 B | 11695 B | 22726 B |
| fits the 24,576-byte EIP-170 limit up to about | 246 | 93 | 38 |

Above those counts a snarkjs verifier cannot be deployed as generated. The estimate says so in `fitsContractSizeLimit` and in a tip. The limits come from a linear fit of the measured sizes.

## Re-running

```bash
node bench/gas/measure.mjs
```

You need circom, snarkjs 0.7.6 and Foundry; see [bench/gas/README.md](../bench/gas/README.md). The script rewrites `results.json`. `packages/core/test/cost.test.ts` then fails if any measured proof falls outside the range the formulas return. Refit the constants in `packages/core/src/cost/index.ts` when that happens.
