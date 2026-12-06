# Verifier gas benchmark

`measure.mjs` measures how much gas the Solidity verifiers that snarkjs generates use, for Groth16, PLONK and FFLONK, at 1, 2, 4, 8, 16 and 32 public signals. It writes [`results.json`](results.json). circom-lens's `cost` command and `estimate_costs` tool use formulas fitted to that file, and a core test (`packages/core/test/cost.test.ts`) fails if the formulas stop covering it.

## What is measured

The gas of a contract's external call to an already deployed verifier's `verifyProof`, in `forge test`. Each verifier is deployed in `setUp`, so the measured call pays the cold account access (EIP-2929) that a real caller pays. That, the call itself and its ABI encoding add about 4.9k gas over the verifier's own execution. The 21k base cost of the transaction and the transaction's calldata are not included; they depend on how your contract is called. `results.json` also records each verifier's deployed bytecode size.

- **Circuit:** `circuits/bench.circom`, with n public inputs and a single constraint. Verifier gas depends on the proof system and the number of public signals, not on the constraint count.
- **Size control:** the same circuit at n = 1 with 1000 extra constraints. The results are in `results.json` under `sizeCheck`.
- **Proofs:** each point is verified with 5 different proofs. PLONK verifiers invert field elements with a loop whose length depends on the proof, so their gas varies by a few thousand from proof to proof. Groth16 and FFLONK do not vary.
- **Setup:** a local powers-of-tau ceremony (power 14) with fixed entropy. It is fine for measuring gas and must never be used for real proofs.

## Run it

You need [circom](https://docs.circom.io/getting-started/installation/), snarkjs 0.7.6 and [Foundry](https://getfoundry.sh/) on `PATH`.

```bash
node bench/gas/measure.mjs
```

It takes about two minutes. Build files go to `build/` and `generated/`, and forge-std to `lib/`; all of them are git-ignored. Commit the new `results.json`, then refit the constants in `packages/core/src/cost/index.ts` if the core test fails.
