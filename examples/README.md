# Examples

Real circuits to try circom-lens on. They also serve as golden tests: `packages/cli/test/examples.test.ts` pins each circuit's totals, the Semaphore ranking, the MiMCSponge row and the mixer's non-linear delta. The other numbers on this page are copied from real output.

Third-party circuits are not copied into this repository. `package.json` pins their npm packages, so install them first, from the repository root:

```bash
npm install && npm run build
```

```bash
npm --prefix examples install --ignore-scripts
```

The commands below run from this `examples/` directory. `circom-lens` here is the npm CLI:

```bash
cd examples && alias circom-lens="npx circom-lens"
```

To try your own changes to circom-lens instead, use the built CLI: `alias circom-lens="node ../packages/cli/dist/main.js"`.

All numbers are at `--O0` (the default) with circom 2.2.3. Other circom versions give slightly different counts.

## Semaphore

[Semaphore](https://github.com/semaphore-protocol/semaphore) v4 (`@semaphore-protocol/circuits@4.14.5`, MIT): anonymous group membership. `semaphore/main.circom` instantiates it with a Merkle tree of depth 20.

```bash
circom-lens breakdown semaphore/main.circom -l node_modules/@semaphore-protocol/circuits/src -l node_modules/circomlib/circuits -l node_modules/@zk-kit/binary-merkle-root.circom/src --by template --sort self --top 8
```

The circuit has 9670 non-linear constraints (27623 total). Ranked by the constraints each template generates itself, `Sigma` (the x⁵ S-box inside Poseidon) comes first: the 22 Poseidon hashes (20 Merkle levels, the identity commitment, the nullifier) cost more than half of the circuit. Without `--sort self`, the wrappers `Poseidon` and `PoseidonEx` would rank right below main's `Semaphore`, with the same share as `Sigma`.

## zk-kit

[zk-kit circuits](https://www.npmjs.com/package/@zk-kit/circuits) (`@zk-kit/circuits@1.0.0-beta`, MIT). Each `*-main.circom` file instantiates one template:

| file | template | non-linear | total |
|---|---|---|---|
| `zk-kit/eddsa-proof-main.circom` | `EddsaProof()` | 4192 | 10884 |
| `zk-kit/ecdh-main.circom` | `Ecdh()` | 2554 | 8131 |
| `zk-kit/poseidon-proof-main.circom` | `PoseidonProof(2)` | 244 | 769 |

```bash
circom-lens breakdown zk-kit/eddsa-proof-main.circom -l node_modules/@zk-kit/circuits/circom -l node_modules/circomlib/circuits --by template
```

## Mixer: MiMC → Poseidon

A minimal Tornado-style withdrawal, written for this repository (MIT): prove that a commitment is a leaf of a depth-20 Merkle tree and reveal its nullifier hash. `mixer/common.circom` holds the circuit; the two entry files differ only in the hash function.

```bash
circom-lens diff mixer/withdraw-mimc.circom mixer/withdraw-poseidon.circom -l node_modules --by template --top 6
```

```
TEMPLATE     NL BEFORE  NL AFTER    Δ NL  Δ TOTAL  STATUS
MiMCSponge       28380         -  −28380   −38013  removed
MiMCFeistel      28380         -  −28380   −37862  removed
Withdraw         28421      5360  −23061   −21369
HashPair         27720      5103  −22617   −21063
MerkleProof      26440      4900  −21540   −20060
Poseidon             -      5319   +5319   +16644  added

non-linear 28421 → 5360 (−23061, −81.1%); total 38247 → 16878 (−21369, −55.9%) at O0; biggest change: MiMCSponge (−28380 non-linear) [heuristic attribution]
7 more changed rows not shown (raise --top to see them).
Attribution is heuristic; deltas compare the same optimization level on both sides.
```

Swapping MiMC for Poseidon cuts the non-linear constraints by 81.1%, and with them proving time. Verifier gas does not change: it depends on the proof system and the three public signals, not on the constraint count.

## Licenses

The `.circom` files in this directory are MIT, like the rest of circom-lens. The packages they include keep their own licenses: Semaphore and zk-kit are MIT, circomlib is GPL-3.0. They are installed from npm, not redistributed here.
