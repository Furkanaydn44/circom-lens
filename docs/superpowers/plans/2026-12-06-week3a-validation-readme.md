# Week 3a: Real-World Validation and README — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show that circom-lens gives correct, readable answers on real open-source circuits, pin those answers with golden tests, and write the README that a first-time visitor reads.

**Architecture:**
- Two core changes fix what a spike on real circuits exposed (2026-12-06, see "Spike findings"):
  - template mode merges parameter variants
  - template mode can rank by a template's own constraints
- Real circuits are not vendored. `examples/package.json` pins their npm packages. A golden test runs only when those packages are installed and circom is 2.2.3.
- The README is written last, from the commands and numbers the golden tests pin.

**Tech Stack:** Node ≥ 22, TypeScript 7, vitest 5, circom 2.2.3. No new runtime dependencies. `examples/` gets its own `package.json`, outside the npm workspaces.

**Spec:** `CLAUDE.md`, sections:
- §1: the agent loop: breakdown → optimize → diff
- §6: template grouping, honest caveats
- §9: golden tests
- §11: week 3, real projects and README
- §12: the README parts of the launch checklist

The user split week 3 on 2026-12-06. **3a** is validation and README. **3b** is Foundry gas measurement, CI, badges and npm publish.

**Out of scope (3b or later):**
- Foundry and snarkjs verifier gas measurement
- a GitHub remote, the CI workflow and the badges that need them
- `npm publish`, package metadata, and how `@circom-lens/core` gets published
- recording the demo GIF: the user records it; this plan writes its script
- prettier display of anonymous component names such as `main.BinaryMerkleRoot_61_2983`

## Spike findings (2026-12-06, circom 2.2.3)

Packages:
- `@semaphore-protocol/circuits@4.14.5`
- `@zk-kit/binary-merkle-root.circom@2.0.0`
- `@zk-kit/circuits@1.0.0-beta`
- `circomlib@2.0.5`

What held up:
- Totals match circom's own output. Semaphore(20) at O0 has 9670 non-linear constraints, 27623 in total; circom prints `non-linear constraints: 9670`, `linear constraints: 17953`.
- Every template name resolves: `unnamedTemplates: 0` and no `templateNameIssues` on Semaphore and on zk-kit's EddsaProof, Ecdh and PoseidonProof.
- Run time is about 0.6 s for Semaphore (4450 components).

Problem 1: **parameter variants are separate rows with the same name.**
- Semaphore's template table lists `Num2Bits` twice: `Num2Bits(253)` and `Num2Bits(252)`.
- The mixer example shows `MiMCSponge ×21`, while the circuit really has 22. The 1-input variant sits in a row below the top-N.
- "91 templates" counts instantiations, not templates.

Problem 2: **wrapper templates crowd the top of the template table.**
- Poseidon, PoseidonEx and Sigma each show 55.3%, because cumulative counts include the children.
- The template that actually generates those constraints is `Sigma` (self 5346). It only shows up because the table is short.
- An agent asking "where are constraints generated?" needs a ranking by self.

## Global Constraints

- Non-linear constraints are the headline metric. Percentages are shares of non-linear (`docs/decisions.md`, 2026-12-04).
- Every result keeps `"attribution": "heuristic"` and its optimization level.
- Never imply that verifier gas depends on the constraint count.
- No new runtime dependencies. Core, cli and mcp keep their current dependencies.
- Do not vendor third-party circuits into the repo. `examples/` holds only our own `.circom` files and the pinned `package.json` and lock file.
- Code, comments, docs and commit messages are in English. Commits use conventional-commit form and end with the Co-Authored-By line.

## Review Focus

1. **A golden test on a machine with another circom version.** Counts differ between circom versions. The test must skip with a message naming the expected version (2.2.3), not fail. Test: Task 3.
2. **Unresolved names under name grouping.** Two different unresolved templates (`template#4`, `template#5`) must stay separate rows; merging by name must not lump them together. Test: Task 1.
3. **The summary's "heaviest" after merging.** It must skip main's template by *name*, not by id. After merging, a row's `templateId` is the smallest merged id, which can differ from the root's. Test: Task 1.
4. **`sort` with instance mode.** A self ranking across depths is not defined in instance mode. CLI `--sort self` without `--by template` exits 2; MCP returns `isError`. Test: Task 2.
5. **README commands that do not run.** Every command block in README.md and examples/README.md must be run once, and its numbers must match the golden test. Check: Task 4, step 4.

---

### Task 1: Template mode merges parameter variants

**Files:**
- Modify: `packages/core/src/templates/index.ts`, `packages/cli/src/format.ts`, `docs/decisions.md`
- Test: `packages/core/test/templates.test.ts`, `packages/cli/test/run.test.ts`

**Interfaces:**
- Produces: a new field on `TemplateRow`.
  ```ts
  /** Distinct templateIds merged into this row: circom gives each parameter instantiation (Num2Bits(252), Num2Bits(253)) its own id. */
  variants: number;
  ```
  - It is 1 for "(no template)" and for an unresolved `template#<id>`.
  - `templateBreakdown` now groups with `groupTemplates(analysis, "name")`, as `diffAnalyses` already does.
  - `groupTemplates(..., "id")` stays as it is.

Behaviour:
- `unnamedTemplates` counts rows whose label starts with `template#`.
- The summary's count is the number of rows, i.e. names: `"<n> templates; …"`.
- `heaviest` is the first row whose `template` differs from `templateLabel(analysis, analysis.tree.templateId)`. Today it is compared by id.
- The CLI template table gets a `VARIANTS` column after `INSTANCES`.

Steps:
- [ ] **Step 1: Write the failing tests** (in `templates.test.ts` and `run.test.ts`).
  - `"merges parameter variants into one row"`. On `templates.circom`: exactly one `Pick` row, with `instances: 2`, `variants: 2`, `templateId: 1`; the summary starts with `"3 templates; "`. This replaces the `[1, "main.p[0]"], [2, "main.p[1]"]` assertion in `"group self counts sum to the total"`.
  - `"keeps different unresolved templates apart"`. Hand-built tree with ids 4 and 5, both unnamed: two rows, `template#4` and `template#5`, each with `variants: 1`.
  - `"heaviest skips main's template by name"`. Hand-built: root id 3 named `T`, a child with id 0 also named `T`, a child with id 1 named `A`. The summary's heaviest is `A`.
  - CLI: the `--by template` header is `["TEMPLATE", "INSTANCES", "VARIANTS", "NON-LINEAR", "%", "TOTAL", "SELF", "EXAMPLE"]`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/templates.test.ts packages/cli/test/run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Count variants as a `Set` of templateIds per row. Update the existing tests that assumed one row per id.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** In decisions.md, update the 2a template-grouping entry: breakdowns now group by name (like diff), and `variants` says how many instantiations were merged. Remove "parameter variants are indistinguishable" from the deferred list in the project memory at the end of the plan. Commit `feat(core): merge parameter variants in template breakdowns`.

### Task 2: Rank templates by their own constraints

**Files:**
- Modify: `packages/core/src/templates/index.ts`, `packages/cli/src/commands/breakdown.ts`, `packages/mcp/src/tools/inputs.ts`, `packages/mcp/src/tools/breakdown.ts`, `packages/mcp/src/prompts.ts`, `docs/mcp.md`
- Test: `packages/core/test/templates.test.ts`, `packages/cli/test/run.test.ts`, `packages/mcp/test/server.test.ts`

**Interfaces:**
- Consumes: `TemplateRow` with `variants` (Task 1).
- Produces:
  ```ts
  export function templateBreakdown(analysis: Analysis, opts?: { topN?: number; sort?: "cumulative" | "self" }): TemplateBreakdownResult;
  // TemplateRow gains: selfPercent: number  — selfNonLinear / total non-linear * 100, one decimal
  // TemplateBreakdownResult gains: sort: "cumulative" | "self"
  ```

Ranking:
- `"cumulative"`, the default, is unchanged.
- `"self"` ranks by `selfNonLinear`, then `self`, then name, then templateId.

With `"self"`, the summary reads `"<n> templates; most own constraints: <T> ×<k> (<selfPercent>% of non-linear) at <opt>"`. It does not skip main's template; with self ranking main is not 100%.

Interfaces:
- **CLI:** `--sort cumulative|self`. With `--by instance` (the default) it is a usage error, exit 2: `--sort needs --by template`. Usage line: `  --sort cumulative|self  rank templates by cumulative (default) or by their own constraints`.
- **MCP:** `constraint_breakdown` gets `sort_by: z.enum(["cumulative", "self"]).default("cumulative")`.
  - `sort_by: "self"` with `group_by: "instance"` → `isError`, `sort_by "self" needs group_by "template"`.
  - Describe it in the schema as "template mode: rank by a template's own constraints instead of including its subcomponents".
- **Prompt:** `optimize-circuit` step 1 becomes:
  `1. Call constraint_breakdown on it twice: group_by "instance", and group_by "template" with sort_by "self" (where constraints are generated, not which wrappers contain them). Non-linear constraints are the metric that matters most.`
  The existing prompt test keeps matching `constraint_breakdown on it twice`.

Steps:
- [ ] **Step 1: Write the failing tests.**
  - core `"sort self ranks the template that generates the constraints first"`. Hand-built: root `M` (self 0) → `W` (self 1 non-linear) → 3 × `S` (self 5 non-linear each). With `sort: "self"` the rows are `[S, W, M]`, and `S.selfPercent` is `93.8`. With the default sort, `M` comes first.
  - core `"self sort is deterministic on ties"`. Two templates with equal self counts come out in name order.
  - CLI `breakdown TEMPLATES --by template --sort self` exits 0. `breakdown NESTED --sort self` exits 2 with `--sort needs --by template`.
  - MCP `sort_by: "self"` with `group_by: "template"` gives rows whose `selfNonLinear` values are non-increasing. With `group_by: "instance"` it gives the exact `isError` message.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/templates.test.ts packages/cli packages/mcp`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Update the `constraint_breakdown` row in `docs/mcp.md` (`sort_by?`). Commit `feat: rank templates by their own constraints (--sort self, sort_by)`.

### Task 3: Real-circuit examples and golden tests

**Files:**
- Create: `examples/package.json`, `examples/package-lock.json` (generated), `examples/README.md`
- Create: `examples/semaphore/main.circom`, `examples/zk-kit/{eddsa-proof,ecdh,poseidon-proof}.circom`
- Create: `examples/mixer/{common,withdraw-mimc,withdraw-poseidon}.circom`
- Create: `packages/cli/test/examples.test.ts`
- Modify: `.gitignore` if needed (`node_modules/` already matches `examples/node_modules`)

**Interfaces:**
- Consumes: `run()` from `packages/cli/src/run.ts`, as `run.test.ts` uses it; Task 1's `variants`; Task 2's `--sort self`.

**`examples/package.json`:**
- `"private": true`, `"name": "circom-lens-examples"`
- exact versions: `circomlib` `2.0.5`, `@semaphore-protocol/circuits` `4.14.5`, `@zk-kit/binary-merkle-root.circom` `2.0.0`, `@zk-kit/circuits` `1.0.0-beta`
- Install: `npm --prefix examples install --ignore-scripts`. Generate and commit the lock file.

**Mains** (our own files; each is 3 lines plus `pragma circom 2.1.5;`):
- `semaphore/main.circom`: `include "semaphore.circom";` and `component main {public [message, scope]} = Semaphore(20);`
- `zk-kit/eddsa-proof.circom` → `EddsaProof()`; `zk-kit/ecdh.circom` → `Ecdh()`; `zk-kit/poseidon-proof.circom` → `PoseidonProof(2)`. Each includes the matching zk-kit file by bare name.

**Mixer:** a minimal Tornado-style withdrawal, our own code (MIT). Write it exactly as below.
- `common.circom` (no includes) holds `MerkleProof(levels)` and `Withdraw(levels)`:
  - The path bit is checked with `p * (1 - p) === 0`.
  - `left <== cur + p * (sib - cur)`, `right <== sib + cur - left`, then `HashPair()` of `left`, `right`.
  - `Withdraw` checks `HashOne()(nullifier) === nullifierHash`, hashes the commitment `HashPair()(nullifier, secret)`, runs it through `MerkleProof`, and checks `root`.
  - It ends with `signal recipientSquare <== recipient * recipient;` and the comment `// Bind the recipient to the proof so it cannot be changed in flight.`
- `withdraw-mimc.circom`:
  - `include "circomlib/circuits/mimcsponge.circom"; include "common.circom";`
  - `HashOne` = `MiMCSponge(1, 220, 1)`, `HashPair` = `MiMCSponge(2, 220, 1)`, each with `k <== 0` and `outs[0]`
  - `component main {public [root, nullifierHash, recipient]} = Withdraw(20);`
- `withdraw-poseidon.circom`: the same, with `poseidon.circom`, `Poseidon(1)([in])` and `Poseidon(2)([a, b])`.

**Include dirs** (relative to `examples/`):
- Semaphore: `-l node_modules/@semaphore-protocol/circuits/src -l node_modules/circomlib/circuits -l node_modules/@zk-kit/binary-merkle-root.circom/src`
- zk-kit: `-l node_modules/@zk-kit/circuits/circom -l node_modules/circomlib/circuits`
- mixer: `-l node_modules`

**Golden values** (O0, circom 2.2.3):

| circuit | non-linear | total | public in / out |
|---|---|---|---|
| semaphore/main | 9670 | 27623 | 2 / 2 |
| zk-kit/eddsa-proof | 4192 | 10884 | 0 / 1 |
| zk-kit/ecdh | 2554 | 8131 | 0 / 2 |
| zk-kit/poseidon-proof | 244 | 769 | 0 / 1 |
| mixer/withdraw-mimc | 28421 | 38247 | 3 / 0 |
| mixer/withdraw-poseidon | 5360 | 16878 | 3 / 0 |

Steps:
- [ ] **Step 1: Write the test.** `examples.test.ts` skips the whole suite, with a reason in the describe title, unless both hold:
  - `examples/node_modules/circomlib` exists
  - `circom --version` contains `2.2.3`

  Tests, through `run([...,"--json"])`:
  - each circuit's totals equal the table above; `unnamedTemplates` is 0 and `templateNameIssues` is `[]` in `--by template`
  - mixer-mimc `--by template`: one `MiMCSponge` row with `instances: 22`, `variants: 2`, `nonLinear: 28380`
  - Semaphore `--by template --sort self`: the first row is `Sigma`
  - `diff mixer/withdraw-mimc.circom mixer/withdraw-poseidon.circom -l node_modules`: `totalDelta.nonLinear` is −23061 and `nonLinearPercent` is −81.1
- [ ] **Step 2:** Run `npx vitest run packages/cli/test/examples.test.ts` before `npm --prefix examples install`. Expected: suite skipped. Then install and run again. Expected: FAIL only where the mains or mixer files are missing.
- [ ] **Step 3: Write the circuits** and `examples/README.md`:
  - one section per circuit: where it comes from, its license (Semaphore and zk-kit are MIT; circomlib is GPL-3.0 and installed, not vendored), and its exact `circom-lens breakdown` command
  - for the mixer: the `diff` command and the numbers it gives
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS with the examples suite running.
- [ ] **Step 5:** Commit `test: golden tests on Semaphore, zk-kit and a mixer example`.

### Task 4: README, license, contributing, changelog, demo script

**Files:**
- Create: `README.md`, `LICENSE` (MIT; the copyright holder line is confirmed with the user before committing, since the core code was ported from a co-owned project), `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/demo.md`
- Modify: `docs/mcp.md` only if a README cross-check finds it out of date

**README.md**, in this order (CLAUDE.md §0, §12). Use the `readme-optimization` skill for the audit pass in Step 3.
1. A one-line pitch: per-component constraint costs for Circom, for AI agents (MCP) and humans (CLI).
2. A demo placeholder: `<!-- demo.gif: see docs/demo.md -->` plus one static excerpt of the mixer diff output (real output from Task 3).
3. What it does: four bullets matching the tools.
4. Quick start:
   - CLI from the built repo (`npm install && npm run build`, then `node packages/cli/dist/main.js …`). Say plainly that `npx circom-lens` arrives with the first npm release.
   - The MCP setup snippet for Claude Code, and a link to `docs/mcp.md` for Cursor and Claude Desktop.
5. Real circuits: the Semaphore template table (`--by template --sort self --top 8`), copied from real output, and the mixer before/after (−81.1% non-linear). Link `examples/README.md`.
6. "What it does not do": heuristic attribution, best at O0; unvalidated gas estimates that depend on the proof system and public signals, not on constraints; no proving or setup; no soundness checks.
7. Requirements: Node ≥ 22, circom ≥ 2.1 (`CIRCOM_PATH`), and how `-l` include dirs work.
8. License: MIT.

**Other files:**
- `CONTRIBUTING.md`: how to build and test, that `examples/` needs `npm --prefix examples install`, conventional commits, and where design decisions live (`docs/decisions.md`).
- `CHANGELOG.md`: Keep a Changelog form, an `## [Unreleased]` section summarizing weeks 1–3a.
- `docs/demo.md`: the 15-second GIF storyboard for the user to record. In Claude Code:
  1. `/mcp__circom-lens__optimize-circuit mixer/withdraw-mimc.circom`
  2. The agent shows MiMC at about 99.9%.
  3. It swaps to Poseidon.
  4. `diff_circuits` shows −81.1%.

  Include the exact setup commands, and the terminal size and font size to use.

Steps:
- [ ] **Step 1:** Write the files.
- [ ] **Step 2:** Run `npm test`. Expected: PASS (docs only).
- [ ] **Step 3:** Audit the README with the `readme-optimization` skill. Fix what it finds. Every claim must match code or a golden value.
- [ ] **Step 4:** Run every command block in README.md and examples/README.md from a clean shell, from the stated directory. Each must succeed, and its numbers must match Task 3's golden values. Record the run in the ledger.
- [ ] **Step 5:** Commit `docs: add README, license, contributing guide, changelog and demo script`.

---

After Task 4, a fresh reviewer subagent on the most capable model reviews the whole branch, with the Review Focus above. Critical and Important findings are fixed red→green; Minor ones are deferred. Then `superpowers:finishing-a-development-branch` runs.
