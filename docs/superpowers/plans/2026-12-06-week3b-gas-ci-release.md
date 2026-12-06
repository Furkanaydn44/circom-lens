# Week 3b: Measured Gas, Public Repo, CI and npm Packaging — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the unvalidated gas formulas with formulas fitted to measured snarkjs verifiers (Groth16, PLONK, FFLONK), put the project on a public GitHub repo with CI, and make `circom-lens` and `circom-lens-mcp` publishable npm packages with core bundled in.

**Architecture:** A standalone benchmark in `bench/gas/` (Node script + Foundry) compiles tiny circuits with n public signals, runs a local trusted setup with snarkjs, exports each verifier, and measures the gas of a `verifyProof` call in `forge test`. Its output, `bench/gas/results.json`, is committed. Core's cost formulas are fitted to it, and a core test fails if they drift from the committed measurements, so CI never needs Foundry. The cli and mcp packages are bundled with tsup so core never ships as its own package.

**Tech Stack:** Node 22, TypeScript 7, vitest 5, circom 2.2.3, snarkjs 0.7.6 (already on PATH), Foundry (forge, prebuilt release binary), tsup (new root devDependency), GitHub Actions.

**Spec:** `CLAUDE.md` (§4, §7 gas notes, §9, §10, §11 week 3, §12). User decisions on 2026-12-06:
- Create the public repo `Furkanaydn44/circom-lens` now and push.
- Bundle core into cli and mcp with tsup. Only `circom-lens` and `circom-lens-mcp` are published.
- Install Foundry and measure.

## Global Constraints

- Code, comments, commits and docs in English; conventional commits; one commit per task (or more), each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never write copy that ties verifier gas to the constraint count. The sentence "verifier gas depends on the proof system and the number of public signals, not on the constraint count" stays in the assumptions.
- No new runtime dependencies. `tsup` is the only new devDependency. The benchmark uses forge-std, installed into a git-ignored `lib/`, and is not an npm dependency.
- Call external binaries with `execFile` and argument arrays, never shell strings (also in `bench/gas/measure.mjs`).
- Limited disk: nothing heavy is vendored. Benchmark build outputs (ptau, zkeys, wasm, generated `.sol`, `lib/`, `out/`, `cache/`) are git-ignored. The Foundry binaries go to `~/.foundry/bin` only.
- `npm publish` is done by the user (it needs their npm login). The agent prepares and dry-runs it, then stops.
- Every user-facing gas result still has `curve: "bn254"`, a `formula`, `assumptions` and `tips`.

## Review Focus

1. **Bundled tarball installed into a clean project.** It must run with no `@circom-lens/core` on the registry. If an import was left external or a path is absolute, it only breaks after publish. The pack smoke script (Task 4) checks this; review it.
2. **A verifier that returns `false` still costs gas.** Measuring a failed verification would record the cheap path. The bench must assert `true` for every point (Task 2).
3. **What "verifier gas" includes.** The gas of a contract's external call to `verifyProof` includes call overhead and cold-account access, but not the transaction's 21k base or its calldata. Docs and assumptions must say exactly this (Tasks 3 and 6).
4. **Golden tests silently skipping in CI.** If circom or `examples/node_modules` is missing, CI goes green without testing anything. With `CIRCOM_LENS_REQUIRE_GOLDEN=1`, a skip must become a failure (Task 5).
5. **Extrapolation past the measured range.** The MCP schema accepts up to 10 000 public signals; measured points go up to 32. The assumptions must name the measured range and that the formula is a linear fit (Task 3).

---

### Task 1: Public GitHub repository

Approved by the user on 2026-12-06 ("Public, şimdi"). This pushes `main` as it is.

- [ ] **Step 1: Create the repo and push main**

```bash
gh repo create Furkanaydn44/circom-lens --public --source . --remote origin --push \
  --description "See where a Circom circuit's constraints come from: per-component breakdowns, diffs and flamegraphs for AI agents (MCP) and the CLI."
```

Expected: `origin` points at `https://github.com/Furkanaydn44/circom-lens.git`, and `main` is pushed.

- [ ] **Step 2: Topics**

```bash
gh repo edit Furkanaydn44/circom-lens --add-topic circom,zero-knowledge,mcp,model-context-protocol,zk-snarks,developer-tools
```

Expected: `gh repo view --json repositoryTopics` lists all six.

- [ ] **Step 3: Branch for the rest**

```bash
git checkout -b week3b
```

No commit in this task.

---

### Task 2: Gas benchmark harness (`bench/gas/`)

**Files:**
- Create: `bench/gas/circuits/bench.circom`
- Create: `bench/gas/measure.mjs`
- Create: `bench/gas/foundry.toml`
- Create: `bench/gas/README.md`
- Create: `bench/gas/results.json` (output, committed)
- Modify: `.gitignore` (add `bench/gas/{lib,out,cache,generated}/`; `build/` is already ignored)

**Interfaces:**
- Produces `bench/gas/results.json`:

  ```json
  {
    "tools": { "circom": "…", "snarkjs": "0.7.6", "forge": "…", "solc": "…", "evm": "…" },
    "metric": "gas of an external call to verifyProof from a contract (call overhead included; tx base cost and outer calldata excluded)",
    "points": [ { "system": "groth16" | "plonk" | "fflonk", "publicSignals": number, "gas": number } ]
  }
  ```

  It has 18 points: three systems × n ∈ {1, 2, 4, 8, 16, 32}. Task 3 reads it.

- [ ] **Step 1: Install Foundry**

Download the official stable release tarball for linux amd64 from `github.com/foundry-rs/foundry` with `gh release download`, extract `forge` (and `anvil`, `cast`) into `~/.foundry/bin`, and put that on `PATH` for this session.

Expected: `forge --version` prints a version. Record it in the ledger.

- [ ] **Step 2: Bench circuit**

`bench.circom`: `template Bench(n)` with `signal input in[n]` (public), `signal input a` (private), and the constraint `a * a === in[0] + … + in[n-1]`, then `component main {public [in]} = Bench(N);`. There are no outputs, so public signals = n. `measure.mjs` writes one main file per n with N substituted.

- [ ] **Step 3: `measure.mjs`**

Plain ESM, Node built-ins only, `execFile` with argument arrays. Steps:

1. Check tools:
   - `snarkjs --version` must contain `0.7.6`; otherwise exit 1 with a message.
   - circom and forge must exist.
2. Local ptau in `bench/gas/build/`, no download:
   - `snarkjs powersoftau new bn128 12`
   - one `contribute` with fixed entropy (`-e=circom-lens-bench`)
   - `prepare phase2`
   - Reuse the file if it exists. If fflonk setup reports the ptau is too small, raise the power and ledger a ruling.
3. For each n, compile: `circom … --r1cs --wasm -o build/n<N>`. Write a witness input: `in = [1…]`, `a` chosen so that `a² = Σin`; use `in = [1, 3, 5, …]`, whose sum is n², so `a = n`.
4. For each system and n:
   - Setup:
     - groth16: `groth16 setup` + one `zkey contribute` (fixed entropy)
     - plonk: `plonk setup`
     - fflonk: `fflonk setup`
   - `wtns calculate`, then prove:
     - groth16: `groth16 prove`
     - plonk: `plonk prove`
     - fflonk: `fflonk prove`
   - Verify off-chain with the matching `verify` command, which must print OK.
   - `zkey export solidityverifier` into `generated/<System>N<n>.sol`. Rename the contract to `<System>N<n>` so all 18 compile together.
   - `zkey export soliditycalldata` gives the arguments.
5. Generate `generated/GasBench.t.sol` (forge-std `Test`). For each point there is one test function that:
   - deploys the verifier
   - calls `verifyProof` with the calldata as Solidity literals (cast the first element of each array literal to `uint256`/`bytes32`)
   - `require`s the result is `true`
   - measures `gasleft()` before and after the external call
   - `console.log("GAS", system, n, used)`
6. Run `forge install --no-git foundry-rs/forge-std` once (into `lib/`), then `forge test --json`.
   - Parse the `GAS` lines from the decoded logs.
   - Fail if any test failed or any of the 18 points is missing.
   - Write `results.json`, sorted by system then n, with tool versions and the metric sentence above.

`foundry.toml`: set `src = "generated"`, `test = "generated"`, `libs = ["lib"]`, an explicit `solc` version and `evm_version = "prague"`. If the installed forge needs different values, rule on it and record the exact values in `results.json.tools`.

- [ ] **Step 4: Run it**

Run: `node bench/gas/measure.mjs`
Expected:
- All 18 forge tests pass.
- `results.json` has 18 points.
- For each system, gas is strictly increasing in n.
- groth16 at n = 1 is in roughly 180k–260k, a sanity check against the published formulas. If it is far outside, investigate with superpowers:systematic-debugging before going on.

- [ ] **Step 5: Cross-check the metric once**

Run `forge test --gas-report` for one point (groth16, n = 4). Compare its `verifyProof` gas with the logged value.
Expected: they differ only by the call overhead (a few hundred to ~3k gas). Ledger both numbers.

- [ ] **Step 6: README and commit**

`bench/gas/README.md` covers:
- prerequisites (circom, snarkjs 0.7.6, forge)
- the one command
- what the metric includes and excludes
- that results are committed and core tests check the formulas against them

```bash
git add .gitignore bench/gas
git commit -m "feat(bench): measure snarkjs verifier gas with Foundry"
```

---

### Task 3: Core cost formulas from measurements (PLONK enabled)

**Files:**
- Modify: `packages/core/src/cost/index.ts`
- Modify: `packages/core/test/cost.test.ts`
- Modify: `packages/mcp/src/tools/cost.ts` (description only, if it says unmeasured)
- Modify: every test that asserts the old PLONK error or `"unvalidated"`. Find them with `grep -rn "has not been measured\|unvalidated" packages/*/test packages/*/src`.

**Interfaces:**
- Consumes: `bench/gas/results.json` (Task 2).
- Produces (changed):
  - `GasEstimate.confidence: "measured"`
  - `estimateVerifierGas` accepts `"plonk"`
  - `UnsupportedEstimateError` stays exported, but nothing throws it for `plonk` any more
  - `GasEstimate` gains `measured: { snarkjs: string; publicSignals: { min: number; max: number } }`

Deriving the constants is deterministic. For each system:
- `per` and `base` come from a least-squares line `gas ≈ base + per·n` over its six points, each rounded to the nearest 10 gas.
- `tol` is the largest |measured − (base + per·n)|, rounded up to the next 100 gas.
- `range(n) = { low: base + per·n − tol, high: base + per·n + tol }`. When `tol` is 0, low equals high.
- `formula` is `"<base/1000, 1 decimal>k + <per/1000, 2 decimals>k·n (±<tol/1000, 1 decimal>k)"`.

Hand-copy the constants into `cost/index.ts`; the test below catches drift.

- [ ] **Step 1: Write the failing tests**

In `cost.test.ts`:
- `test("every system's range contains every measured point")`
  - Read `bench/gas/results.json` (path from `import.meta.dirname`).
  - For every point, `estimateVerifierGas({proofSystem, publicSignals}).gas.low <= gas <= .high`.
  - Each range is at most 2·tol wide.
- `test("plonk is measured like the others")`
  - `confidence === "measured"`
  - `formula` matches `/^\d+\.\dk \+ \d+\.\d\dk·n/`
- `test("summary names the measurement")`
  - For groth16 at n = 3, the summary is exactly `"groth16 verifier ≈ <range> gas for 3 public signals (measured, snarkjs 0.7.6)"`, with `<range>` computed from the constants as in `range()`.
- `test("assumptions name the metric, the measured range and the linear fit")`
  - The assumptions contain the metric sentence from `results.json`.
  - They contain `"measured for 1–32 public signals; larger counts extrapolate the linear fit"`.
  - They contain the unchanged constraint-count sentence.
- Keep the existing RangeError and constraint-count tests.
- Update the tip test's expected n = 1 range to the new constants.
- Delete the "plonk is rejected" test.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run packages/core/test/cost.test.ts`
Expected: FAIL. The plonk test hits `UnsupportedEstimateError`, the ranges miss the measured points, and the summary still says "unvalidated estimate".

- [ ] **Step 3: Implement**

Put the fitted `FORMULAS` for all three systems into `cost/index.ts`. Change the module doc comment and `ASSUMPTIONS`; keep the constraint-count sentence verbatim. Assumptions should include:
- the snarkjs/solc/evm versions from `results.json`
- the metric sentence
- the measured-range sentence
- "BN254 precompiles at EIP-1108 prices"

Summary suffix: `(measured, snarkjs 0.7.6)`.

- [ ] **Step 4: Fix the adapters and their tests**

The CLI help already lists plonk. Update MCP and CLI tests that expected the plonk error, so they now expect a successful estimate.

Run: `npm test > .superpowers/t3.log 2>&1; tail -5 .superpowers/t3.log`
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages
git commit -m "feat(cost): fit verifier gas to measured snarkjs verifiers, add plonk"
```

---

### Task 4: Bundle core into the published packages (tsup)

**Files:**
- Modify: root `package.json` (devDependency `tsup`; `build` script)
- Create: `packages/cli/tsup.config.ts`, `packages/mcp/tsup.config.ts`
- Modify: `packages/cli/package.json`, `packages/mcp/package.json`, `packages/core/package.json`
- Create: `packages/cli/README.md`, `packages/mcp/README.md` (short npm-page READMEs with absolute GitHub links)
- Create: `scripts/pack-smoke.sh`
- Modify: `.gitignore` (`packages/*/LICENSE`)

**Interfaces:**
- Produces: the tarballs `circom-lens-<v>.tgz` and `circom-lens-mcp-<v>.tgz`. Each contains `dist/main.js` (bundled, shebang kept), `package.json`, `README.md` and `LICENSE`, and nothing else.
- `scripts/pack-smoke.sh` takes no arguments and exits 0 on success. Task 5's CI runs it.

- [ ] **Step 1: Write the failing smoke check**

`scripts/pack-smoke.sh` (bash, `set -euo pipefail`):
1. Create a temp dir with `mktemp -d` and register a trap to remove it.
2. `npm pack --pack-destination <tmp>` in `packages/cli` and `packages/mcp`.
3. Check each tarball's file list (`tar -tzf`): exactly `package/dist/main.js`, `package/package.json`, `package/README.md`, `package/LICENSE`, plus `.map` files if tsup emits sourcemaps (it should not).
4. In `<tmp>/app`, run `npm init -y`, then `npm install <both tgz>`, which pulls only `@modelcontextprotocol/sdk` and `zod` from the registry.
5. Assert:
   - `npx circom-lens cost --system groth16 --public-inputs 2` exits 0 and prints `groth16 verifier ≈`.
   - `npx circom-lens --help` exits 0.
   - Starting `npx circom-lens-mcp` with `CIRCOM_LENS_ROOT=<tmp>/app` prints `circom-lens-mcp: root` on stderr within 5 s; then kill it.
   - Neither installed `package.json` lists `@circom-lens/core`.

Run: `bash scripts/pack-smoke.sh`
Expected: FAIL. The current tarball depends on `@circom-lens/core`, which is not on npm, so the install fails or the file-list check fails.

- [ ] **Step 2: Implement bundling**

- Root:
  - `npm install -D tsup`
  - `"build": "tsc -b packages/core && npm run build -w circom-lens -w circom-lens-mcp"`
  - `typecheck` is unchanged. It still type-checks cli/mcp `src` through their test tsconfigs.
- `tsup.config.ts`, the same in both packages:
  - `entry: ["src/main.ts"]`, `format: "esm"`, `platform: "node"`, `target: "node22"`
  - `noExternal: ["@circom-lens/core"]`, `clean: true`, `sourcemap: false`, `dts: false`
- cli/mcp `package.json`:
  - Build script: `"build": "tsup"`.
  - Move `@circom-lens/core` to `devDependencies`.
  - `"prepack": "cp ../../LICENSE LICENSE"`.
  - Add `repository` (`{type: git, url: git+https://github.com/Furkanaydn44/circom-lens.git, directory: packages/<x>}`), `homepage`, `bugs`.
  - Keywords: the six topics plus `cli` or `mcp-server`.
  - `"author": "Furkan (Furkanaydn44)"`.
  - `files` stays `["dist"]`; npm always adds README and LICENSE.
- core `package.json`: `"private": true`.
- `cli/tsconfig.json` and `mcp/tsconfig.json`: no emit change is needed (tsup emits). If `tsc -b` in `build` no longer covers them, keep the `references` for editor support.
- Package READMEs:
  - one-liner
  - the install line (`npx circom-lens …` / the MCP config line, both labeled "after the first release" until Task 7)
  - one example
  - "Docs: https://github.com/Furkanaydn44/circom-lens"
  - All links absolute, no raw HTML.

- [ ] **Step 3: Verify**

Run: `npm run build && npm run typecheck && bash scripts/pack-smoke.sh`
Expected:
- The build succeeds.
- `head -1 packages/*/dist/main.js` is `#!/usr/bin/env node`.
- The smoke script exits 0.

Run: `npm test > .superpowers/t4.log 2>&1; tail -5 .superpowers/t4.log`
Expected: all pass. The stdio MCP test now runs the bundled `dist/main.js`.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json .gitignore packages scripts
git commit -m "build: bundle core into the cli and mcp packages with tsup"
```

---

### Task 5: CI on GitHub Actions

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `packages/cli/test/examples.test.ts` (the `CIRCOM_LENS_REQUIRE_GOLDEN` gate)

- [ ] **Step 1: Write the failing gate test**

In `examples.test.ts`, add `test("golden prerequisites are present when CIRCOM_LENS_REQUIRE_GOLDEN=1")`.
- It runs only when `process.env.CIRCOM_LENS_REQUIRE_GOLDEN === "1"`, using `test.runIf`.
- It asserts `ready`, with failure message `why`.

Run: `CIRCOM_LENS_REQUIRE_GOLDEN=1 CIRCOM_PATH=/bin/false npx vitest run packages/cli/test/examples.test.ts`
Expected: FAIL with "needs circom 2.2.3, found none".

Run: `CIRCOM_LENS_REQUIRE_GOLDEN=1 npx vitest run packages/cli/test/examples.test.ts`
Expected: PASS locally, where circom 2.2.3 and the examples are installed.

This test is new behaviour and passes as soon as it is written, because the gate is the test itself. The RED run is the `/bin/false` one.

- [ ] **Step 2: Workflow**

`ci.yml`:
- Triggers: `on: push` (branches: main) and `pull_request`.
- `permissions: contents: read`.
- Job `test` on `ubuntu-latest`, matrix `node: [22, 24]`. Steps:
  1. checkout
  2. setup-node (with npm cache)
  3. `npm ci`
  4. Install circom: download `https://github.com/iden3/circom/releases/download/v2.2.3/circom-linux-amd64` with curl, check a pinned sha256 with `sha256sum -c`, `chmod +x`, add it to `$GITHUB_PATH`.
     - To get the hash: download the asset once into the scratchpad and run `sha256sum`. Compare it with `sha256sum "$(which circom)"`; if they differ, ledger it and pin the release asset's hash.
  5. `npm --prefix examples ci --ignore-scripts`
  6. `npm run typecheck`
  7. `npm test` with `env: CIRCOM_LENS_REQUIRE_GOLDEN: "1"`
  8. `bash scripts/pack-smoke.sh`
- Pin actions to major versions (`actions/checkout@v4`, `actions/setup-node@v4`); bump them if newer majors exist.

- [ ] **Step 3: Commit**

```bash
git add .github packages/cli/test/examples.test.ts
git commit -m "ci: typecheck, tests with golden circuits, and pack smoke on Node 22 and 24"
```

- [ ] **Step 4: Verify on GitHub**

Push the branch (`git push -u origin week3b`) and `gh run watch` the triggered run once.
Expected: both matrix jobs green. On failure, `gh run view --log-failed`; a CI-only difference (git identity, paths) is fixed in code or tests, red→green locally where reproducible, as an extra commit.

---

### Task 6: Docs for measured gas, the repo URL and badges

**Files:**
- Modify: `README.md`, `docs/mcp.md`, `docs/decisions.md`, `docs/demo.md`, `CONTRIBUTING.md`, `CHANGELOG.md`
- Create: `docs/gas.md`

Verification is a claim check: every number and command in the changed docs is copied from real output or from `results.json`.

- [ ] **Step 1: `docs/gas.md`**

- What is measured: the metric sentence and its exclusions, a 21k tx base plus calldata on top.
- The tool versions.
- A table with system and n ∈ {1, 2, 4, 8, 16, 32} as columns or rows, from `results.json`.
- The fitted formulas.
- How to re-run (`node bench/gas/measure.mjs`).
- The hashing-public-signals tip.
- No sentence ties gas to the constraint count except to deny it.

- [ ] **Step 2: README**

- Replace `<this repository>` with `https://github.com/Furkanaydn44/circom-lens`.
- Add a badge row under the title: CI status (the workflow badge) and license only. The npm badge comes in Task 7.
- Status line: drop "the gas formulas have not been checked against deployed verifiers"; keep "not on npm yet".
- "What it does": the gas bullet says "Groth16, PLONK or FFLONK … fitted to measured snarkjs verifiers ([how](docs/gas.md))".
- "What it does not do": replace the "Gas numbers are estimates, not measurements yet" bullet with "**Gas is a fitted measurement, not a quote.**" and the metric's exclusions. Keep the constraint-count sentence.
- Run `cost` once and paste a real output line in the README if there is a natural spot. Do not invent one.

- [ ] **Step 3: The other docs**

- `docs/mcp.md`: the `estimate_costs` row (plonk supported), and "What it does not do" gas bullet as in the README.
- `docs/decisions.md`: a new dated entry `2026-12-06: Measured verifier gas, bundled packages, CI` covering:
  - the metric
  - the local ptau
  - the fit and tolerance rule
  - the drift test
  - PLONK enabled
  - core bundled and private
  - CI's golden gate
  
  Mark the old "unvalidated" bullet as superseded (one line, no deletion).
- `docs/demo.md`: add `-e CIRCOM_LENS_ROOT="$PWD"` to the MCP setup line (deferred minor from 3a).
- `CONTRIBUTING.md`: a "Gas benchmark" paragraph pointing to `bench/gas/README.md`.
- `CHANGELOG.md` Unreleased:
  - "Changed: verifier gas fitted to measured snarkjs verifiers"
  - "Added: PLONK estimates, `bench/gas`"

- [ ] **Step 4: Verify links and commit**

Check that every relative link in the changed Markdown files resolves:
```bash
grep -o '](\([^)#]*\)' README.md docs/*.md CONTRIBUTING.md
```
and check each target exists.

Run: `npm test > .superpowers/t6.log 2>&1; tail -3 .superpowers/t6.log`
Expected: all pass.

```bash
git add README.md docs CONTRIBUTING.md CHANGELOG.md
git commit -m "docs: measured gas, repository URL, CI badge"
```

---

### Task 7: Release prep for 0.1.0 (stops before publish)

**Files:**
- Modify: `packages/cli/package.json`, `packages/mcp/package.json` (`"version": "0.1.0"`)
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Version and changelog**

- Set both versions to `0.1.0`. Core stays private at `0.0.0`.
- In `CHANGELOG.md`, rename `[Unreleased]` to `[0.1.0] - <publish date>`, leaving the date as `YYYY-MM-DD` until the user publishes. Add an empty `[Unreleased]` above it.

- [ ] **Step 2: Dry run**

Run: `npm run build && bash scripts/pack-smoke.sh && (cd packages/cli && npm publish --dry-run) && (cd packages/mcp && npm publish --dry-run)`
Expected:
- The smoke check passes.
- Each dry run lists 4 files, with version 0.1.0 and the right name.

- [ ] **Step 3: Commit, then stop**

```bash
git add packages/cli/package.json packages/mcp/package.json package-lock.json CHANGELOG.md
git commit -m "chore: prepare 0.1.0"
```

Then the branch is finished (final review, then finishing-a-development-branch). After it is merged, the user runs `npm login`, then `npm publish` in `packages/cli` and `packages/mcp`.

**Post-publish follow-up (not part of this branch):** after the user confirms the publish:
- set the CHANGELOG date
- switch the README and package READMEs from build-from-source to `npx circom-lens` / `npx -y circom-lens-mcp`
- add the npm version badge
- tag `v0.1.0`

These are one small docs commit.
