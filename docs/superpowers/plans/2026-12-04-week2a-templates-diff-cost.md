# Week 2a: O0 default, template grouping, diff, verifier gas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship three things in core and the CLI:
- `circom-lens breakdown --by template`
- `circom-lens diff` (two files, or one file against a git ref)
- `circom-lens cost`

Also switch the analysis default to `--O0`, with non-linear constraints as the headline metric.

**Architecture:** All logic stays in `packages/core`, which uses only `node:*` imports. The new modules are:
- `source/`: a lightweight `.circom` scanner for template names.
- `templates/`: name resolution and template grouping.
- `diff/`: compares analyses and orchestrates comparisons.
- `git/`: materializes a git ref into a temp dir.
- `cost/`: verifier gas formulas.

`packages/cli` gets one module per command. The MCP server and HTML flamegraph are plan 2b and out of scope here.

**Tech Stack:** Node ≥ 22, TypeScript 7 (strict, ESM), vitest 5, circom 2.2.3, git + tar (for `--ref` only).

**Spec:** `CLAUDE.md` (§5–§8). Decisions made in week 2 planning, 2026-12-04:
- (a) The default optimization becomes **O0**, and **non-linear** constraints are the headline metric. On `arrays.circom`, O1 put all 4 constraints in `main`; O0 spread its 15 across the components, and both levels had 3 non-linear.
- (b) Week 2 is split. This plan (2a) is core + CLI. Plan 2b is MCP + flamegraph.

Decision log: `docs/decisions.md`.

## Global Constraints

- No new dependencies in `core` or `cli`, runtime or dev. The MCP SDK and zod come in 2b, in `packages/mcp` only.
- Every result is structured JSON plus a one-line `summary`. It includes `"attribution": "heuristic"` (where attribution is involved) and `optimization`.
- Output is bounded: `topN` (default 15) and `maxDepth` (default 3), plus `truncated` and `omittedRows`.
- External binaries (`circom`, `git`, `tar`) run only through `execFile` with an argument array, never a shell string.
- Errors are typed `CircomLensError` subclasses in core. The CLI maps them to exit 1 and usage errors to exit 2. Anything else crashes, because it is a bug.
- No copy may imply that verifier gas depends on constraint count. Gas depends on the proof system and the number of public signals.
- Temp dirs are always removed (`try/finally`).
- Strict TS, no `any`, no silent `catch`. English code and docs. Conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Invariant: per-component `self` counts, and per-template-group `self` counts, each sum to the total constraints. Otherwise throw `InvariantError`.
- One task = one commit on branch `week2a`. Add a short `docs/decisions.md` entry in the same commit whenever a task makes a design choice.

## Facts pinned by probing circom 2.2.3 (2026-12-04)

- An anonymous component (`y <== Mul()(a, b)`) gets an instance segment named `<Template>_<line>_<offset>`, for example `main.p[0].Mul_9_254`.
- Different parameters give different `componentId`s. `Pick(1)` and `Pick(2)` get ids 1 and 2, and `Mul()` has id 0 everywhere. So the `templateId` → name mapping is many-to-one.
- O1 removes linear constraints, so non-linear counts at O0 track O1 closely. They are not identical: a product with a wire that O1 turns into a constant becomes linear.

## Review Focus

1. **circomlib-style includes** resolved through `-l` (`include "circomlib/circuits/poseidon.circom";`), with nested include chains. Names resolve. A missing include becomes an `issues` entry, never a crash. Test in Task 2.
2. **A component variable assigned different templates in different branches** (`if (n==1) { m = A(); } else { m = B(); }`). The name is `null`, never a wrong name. Test in Task 3.
3. **A template nested inside an instance of the same template** (recursive structures). The group's `cumulative` must not double count. Test in Task 3.
4. **A renamed or moved component in a diff.** It shows as `removed` + `added`, and the total delta is still exact. Test in Task 6.
5. **Hostile or odd `--ref` input:**
   - a ref starting with `-` (option injection)
   - a ref where the file does not exist
   - a repo path with spaces and `İ`

   Each gives `GitRefError` with a clear message, and git never receives the ref as an option. Test in Task 7.

---

### Task 1: O0 default and non-linear headline

**Files:**
- Modify: `packages/core/src/circom/index.ts` (default `optimization` `"O1"` → `"O0"`, and its doc comment)
- Modify: `packages/core/src/breakdown/index.ts`
- Modify: `packages/cli/src/run.ts` (USAGE: `default --O0`), `packages/cli/src/format.ts`
- Modify: `CLAUDE.md` §5, §6 (default O0, non-linear headline), `docs/decisions.md`
- Test: `packages/core/test/breakdown.test.ts`, `packages/core/test/compile.test.ts`, `packages/cli/test/run.test.ts`

**Interfaces:**
- Produces: `BreakdownRow.percent` now means the **share of non-linear constraints**: `cumulativeNonLinear / totals.nonLinear * 100`, one decimal, 0 when `totals.nonLinear === 0`. Rows rank by `nonLinear` desc, then `cumulative` desc, then depth asc, then path. The other fields are unchanged.

Steps:

- [ ] **Step 1: Update and write the failing tests.**
  - `compile.test.ts`: compiling without `optimization` reports `optimization: "O0"`.
  - `breakdown.test.ts`:
    - `"ranks rows by non-linear count, then cumulative, then depth, then path"`: a hand-built tree where `main.a` has more total but fewer non-linear constraints than `main.b`. `main.b` must rank first.
    - `percent` equals the non-linear share.
    - The summary for the nested fixture at O0 is exactly `1 non-linear constraints (4 total) at O0; largest component: main.m (100% of non-linear) [heuristic attribution]`. These numbers were checked on 2026-12-04.
    - `"a zero-constraint circuit with subcomponents says 'no constraints'"`. This fixes a deferred week 1 finding. Build a tree with children and `cumulative` 0; the summary tail is `no constraints`. `no subcomponents` stays only for a tree without children.
  - `run.test.ts`:
    - The breakdown table header is `COMPONENT  NON-LINEAR  %  TOTAL  SELF`, columns in that order.
    - At O0 the footer reads `% = share of non-linear constraints. At O0, TOTAL includes linear constraints that O1/O2 builds mostly remove.`
    - At O1/O2 the footer reads `% = share of non-linear constraints. Attribution is heuristic; --O0 (the default) attributes most faithfully.`
- [ ] **Step 2:** Run `npx vitest run packages/core/test/breakdown.test.ts packages/cli/test/run.test.ts packages/core/test/compile.test.ts`. Expected: the new and updated assertions FAIL.
- [ ] **Step 3: Implement.**
  - Summary head: `${nonLinear} non-linear constraints (${constraints} total) at ${opt}`.
  - `largest` is the first eligible node in rank order with `depth > 0 && cumulative > 0`. Its text is `largest component: ${path} (${percent}% of non-linear)`.
  - Keep the existing O1 "all of them attributed to main itself" branch.
  - Update the week 1 tests whose literal strings change. Do not weaken them.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: everything passes.
- [ ] **Step 5:** Update CLAUDE.md §5 ("default `--O0` for analysis; `--O1/--O2` available") and §6, and add a decisions.md entry with the arrays.circom evidence. Commit `feat!: default to O0 and rank by non-linear constraints`.

### Task 2: `.circom` source scanner

**Files:**
- Create: `packages/core/src/source/index.ts`
- Test: `packages/core/test/source.test.ts` (writes small `.circom` files into a `mkdtemp` dir; no circom needed)

**Interfaces:**
- Produces:
  ```ts
  export interface SourceScan {
    /** Template of `component main ... = T(...)`, or null when not found. */
    mainTemplate: string | null;
    /** Template name -> (component variable -> candidate template names, unique, source order). */
    templates: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
    /** Human-readable problems (unreadable include, ...). Never thrown. */
    issues: string[];
  }
  export async function scanSource(source: string, includeDirs?: readonly string[]): Promise<SourceScan>;
  ```

This is a lexical scanner, not a parser. Rules:
1. Read the file and record its `include "<p>";` targets. Strip `//` and `/* */` comments before matching anything else, but find includes on the comment-stripped text with string contents kept.
2. Resolve an include the way circom does: relative to the including file's directory first, then each include dir in order. Visit each real path at most once, so cycles are safe. An unresolvable include adds the issue `include "<p>" from <file> not found`, and the scan continues.
3. Templates: `\btemplate\s+(?:(?:parallel|custom)\s+)*(Name)\s*\(`. The body is found by brace matching from the first `{` after the parameter list.
4. Inside a body, a component assignment is `name` (optionally followed by `[...]` index groups), then a single `=` (not part of `==`, `<==`, `<=`, `>=`, `!=`), then `T(`. **`T` must be a known template name** from any scanned file. This discards function calls such as `var x = f(3)`. Collect the candidates after all files are scanned.
5. Main: `\bcomponent\s+main\b[^=]*=\s*(?:parallel\s+)?(Name)\s*\(` in the entry file.

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `"finds main and per-template component variables"`: the source of `templates.circom` from Task 3. Expect `mainTemplate === "Top"`, `templates.get("Top")!.get("p")` to equal `["Pick"]`, and `templates.get("Pick")!.get("m")` to equal `["Mul"]`.
  - `"ignores comments and function calls"`: a commented-out `// c = Fake();` and `var k = f(2);`. Neither appears.
  - `"records every candidate of a branch-assigned component"`: `if (n == 1) { m = A(); } else { m = B(); }` → `["A", "B"]`.
  - `"resolves includes relative to the file, then include dirs, and nested chains"`: the chain is `main.circom` → `include "lib/a.circom"` (relative), and `a.circom` → `include "circomlib/circuits/b.circom"`, found only via an include dir. Templates from all three files are present.
  - `"reports a missing include as an issue"`: `issues` has one entry matching `/include "nope.circom" from .*main.circom not found/`, and the scan still returns the main file's templates.
  - `"handles parallel/custom templates and include cycles"`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/source.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `scanSource` as specified. Export it and `SourceScan` from `packages/core/src/index.ts`. A read failure on the *entry* file is a `SourceFileError`. A failure on an include is an issue.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Add a decisions.md entry ("lexical scanner, not a parser; why; known blind spots: components created inside functions, names built by macros"). Commit `feat(core): add lightweight circom source scanner`.

### Task 3: Template names and template breakdown (core)

**Files:**
- Create: `packages/core/test/fixtures/circom/templates.circom` (the content below). Then run `regenerate.sh` and commit the `templates.O{0,1,2}.{r1cs,sym}` outputs.
- Create: `packages/core/src/templates/index.ts`
- Modify: `packages/core/src/breakdown/index.ts` (`analyzeCircuit` scans the source and fills the new `Analysis` fields), `packages/core/src/index.ts`, `docs/attribution.md` (new section "Template names")
- Test: `packages/core/test/templates.test.ts`

```circom
pragma circom 2.2.0;
template Mul() { signal input a; signal input b; signal output c; c <== a * b; }
template Pick(n) {
  signal input x;
  signal output y;
  component m;
  if (n == 1) { m = Mul(); } else { m = Mul(); }
  m.a <== x; m.b <== x;
  y <== Mul()(m.c, x);
}
template Top() {
  signal input x;
  signal output y;
  component p[2];
  p[0] = Pick(1);
  p[1] = Pick(2);
  p[0].x <== x; p[1].x <== x;
  y <== p[0].y + p[1].y;
}
component main = Top();
```

**Interfaces:**
- Consumes: `SourceScan` and `scanSource` (Task 2); `ComponentIndex` and `ROOT` (attribute); `ComponentNode` (tree).
- Produces:
  ```ts
  // Analysis gains:
  templateNames: ReadonlyMap<number, string>;   // templateId -> name, resolved ids only
  templateNameIssues: string[];                  // scan issues + resolution conflicts, at most 10

  export function resolveTemplateNames(index: ComponentIndex, scan: SourceScan): { names: Map<number, string>; issues: string[] };

  export interface TemplateRow {
    template: string;          // resolved name, or `template#<id>` when unresolved, or "(no template)"
    templateId: number | null; // null only for "(no template)"
    instances: number;
    self: number;
    selfNonLinear: number;
    cumulative: number;        // summed over outermost instances only (see rule)
    nonLinear: number;         // cumulative non-linear, same rule
    percent: number;           // nonLinear / totals.nonLinear * 100, one decimal
    example: string;           // lexicographically smallest instance path
  }
  export interface TemplateBreakdownResult {
    summary: string; attribution: "heuristic"; optimization: Optimization; circomVersion: string;
    totals: CircuitTotals; groupBy: "template"; rows: TemplateRow[]; truncated: boolean; omittedRows: number;
    unnamedTemplates: number;  // groups whose name could not be resolved
  }
  export function templateBreakdown(analysis: Analysis, opts?: { topN?: number }): TemplateBreakdownResult;
  /** Internal grouping, reused by diff (Task 6). key "id" groups by templateId; "name" merges ids with the same name. */
  export function groupTemplates(analysis: Analysis, key: "id" | "name"): TemplateRow[];
  ```

**Resolution rule.**
- `main`'s template is `scan.mainTemplate`.
- For a child segment, strip `[...]` to get the variable name and look it up in the parent's template. Exactly one candidate means that name. Zero or several candidates mean the segment is unresolved.
- A segment matching `^([A-Za-z_$][\w$]*)_\d+_\d+$` that is not a declared variable is an anonymous component, named by group 1.
- An unresolved parent makes the child unresolved.
- A `templateId` takes the name its resolved instances agree on. If they disagree, the id is unresolved and an issue is added: `templateId <id> resolves to both <a> and <b>`.

**Grouping rule.**
- `self` and `selfNonLinear` sum over every instance.
- `cumulative` and `nonLinear` sum only over instances that have **no ancestor in the same group**. This makes nested same-template instances count once.
- Rank by `nonLinear` desc, then `cumulative` desc, then `template`.
- If the group `self` sums differ from `totals.constraints`, throw `InvariantError`.
- Nodes with `templateId === null` go to `"(no template)"`.

**Summary:** `${n} templates; heaviest: ${template} ×${instances} (${percent}% of non-linear) at ${opt} [heuristic attribution]`. When `unnamedTemplates > 0`, append `; ${k} unnamed`.

Steps:

- [ ] **Step 1: Write the failing tests.** They use committed fixtures: `parseSym` on `templates.O0.sym`, plus `scanSource` on `templates.circom`.
  - `"resolves names from the source"`: `names` is `{3: "Top", 1: "Pick", 2: "Pick", 0: "Mul"}`.
  - `"names anonymous components by their template prefix"`: `main.p[0].Mul_9_254` resolves through `Mul`.
  - `"leaves a branch-ambiguous component unnamed"`: an in-memory scan where `m` has candidates `["A", "B"]`. That id is absent from `names`.
  - `"does not double count nested instances of one template"`: a hand-built tree `main(T) → a(T) → b(T)` with self 1 each. The T group has `self` 3, `cumulative` 3 and `instances` 3.
  - `"group self counts sum to the total"`: `templateBreakdown` on the live O0 compile of `templates.circom` (`describe.skipIf(!hasCircom)`). Mul has 4 instances; there are two Pick rows (ids 1, 2) with examples `main.p[0]` and `main.p[1]`; the sum of `self` equals `totals.constraints`.
  - `"key 'name' merges parameter variants"`: `groupTemplates(a, "name")` has one Pick row with 2 instances.
  - `"a scan issue surfaces in templateNameIssues"`: a source with a missing include.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/templates.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `resolveTemplateNames`, `groupTemplates` and `templateBreakdown`. `analyzeCircuit` calls `scanSource(opts.source, opts.includeDirs)` after a successful compile. Update the hand-built `Analysis` objects in existing tests with `templateNames: new Map(), templateNameIssues: []`.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Write the `docs/attribution.md` "Template names" section, covering the rules above and the blind spots. Commit `feat(core): resolve template names and group constraints by template`.

### Task 4: `breakdown --by template` (CLI)

**Files:**
- Modify: `packages/cli/src/run.ts` (option `--by instance|template`, default `instance`), `packages/cli/src/format.ts`
- Test: `packages/cli/test/run.test.ts`

**Interfaces:**
- Consumes: `templateBreakdown` and `TemplateBreakdownResult` (Task 3).
- Produces: `formatTemplateTable(result: TemplateBreakdownResult): string`

The table header is `TEMPLATE  INSTANCES  NON-LINEAR  %  TOTAL  SELF  EXAMPLE`, rows in rank order. `--depth` is ignored with `--by template`; `--top` applies.

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `--by foo` exits 2.
  - `breakdown templates.circom --by template` exits 0, prints a `Mul` row with `4` in the INSTANCES column, and prints the summary line.
  - `--by template --json` parses, with `groupBy === "template"`.
- [ ] **Step 2:** Run `npx vitest run packages/cli/test/run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the option, the dispatch to `templateBreakdown`, and the formatter. The footer is the same as Task 1. When `unnamedTemplates > 0`, add the line `Unnamed templates show as template#<id>; see templateNameIssues in --json.`
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(cli): add breakdown --by template`.

### Task 5: Verifier gas estimate (core) and `cost` command (CLI)

**Files:**
- Create: `packages/core/src/cost/index.ts`
- Create: `packages/cli/src/args.ts` (shared: `UsageError`, `integerOption`, the optimization flags, `reportError`)
- Create: `packages/cli/src/commands/breakdown.ts`, `packages/cli/src/commands/cost.ts`
- Modify: `packages/cli/src/run.ts` (becomes a dispatcher: global usage, `<command> --help`, error-to-exit-code mapping), `packages/cli/src/format.ts`
- Test: `packages/core/test/cost.test.ts`, `packages/cli/test/run.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ProofSystem = "groth16" | "fflonk" | "plonk";
  export class UnsupportedEstimateError extends CircomLensError {}
  export interface GasEstimate {
    summary: string; proofSystem: ProofSystem; curve: "bn254"; publicSignals: number;
    gas: { low: number; high: number }; formula: string; assumptions: string[];
    confidence: "unvalidated"; tips: string[];
  }
  export function estimateVerifierGas(opts: { proofSystem: ProofSystem; publicSignals: number; curve?: "bn254" }): GasEstimate;
  ```
  The CLI command module shape, which `diff` reuses in Task 8, is `{ usage: string; run(argv: readonly string[], io: Io): Promise<number> }`.

**Formulas** (from CLAUDE.md §7). `n` is the number of public signals, meaning public inputs + public outputs (snarkjs counts both).
- **groth16:** `low = 181_000 + 6_000·n`, `high = 207_000 + 7_160·n`. Formula string: `181k + 6k·n … 207k + 7.16k·n`.
- **fflonk:** `low = high = 200_000 + 900·n`. Formula string: `200k + 0.9k·n`.
- **plonk:** throw `UnsupportedEstimateError("PLONK verifier gas has not been measured yet; use groth16 or fflonk")`.
- A non-integer or negative `n` throws `RangeError`.

Exact copy:
- `assumptions`:
  - `"snarkjs-generated Solidity verifier on BN254 (EIP-196/197 precompiles, EIP-1108 prices)"`
  - `"verifier gas depends on the proof system and the number of public signals, not on the constraint count"`
  - `"formula from published benchmarks; not yet validated against a deployed verifier"`
- `tips`, only when `n > 1`: `"Hashing the ${n} public signals into one inside the circuit would cut verifier gas to about ${low1}–${high1}, at the cost of extra constraints for the hash."` Here `low1` and `high1` are the estimate for `n = 1`, formatted like the summary.
- `summary`: `groth16 verifier ≈ 199k–228k gas for 3 public signals (unvalidated estimate)`. Round to the nearest k. When `low === high`, show one number.

CLI:
- `circom-lens cost --system <groth16|fflonk|plonk> (--public-inputs N | <file.circom>) [--O0|--O1|--O2] [-l DIR] [--json]`
- With a file, compile it and use `publicOutputs + publicInputs`.
- Giving both a file and `--public-inputs`, or neither, is a usage error (exit 2).
- Plain output is the summary line, then `formula:`, then the assumptions as `- ` bullets, then the tips.

Steps:

- [ ] **Step 1: Write the failing tests.**
  - core:
    - groth16 with n=3 gives `{low: 199_000, high: 228_480}`.
    - fflonk with n=0 gives `{low: 200_000, high: 200_000}`.
    - plonk throws `UnsupportedEstimateError`.
    - n=1.5 throws `RangeError`.
    - n=1 has no tips; n=4 has one tip containing `"Hashing the 4 public signals"`.
    - No string in the result matches `/constraint count/` except the assumption above.
  - CLI:
    - `cost --system groth16 --public-inputs 3` exits 0, and stdout contains `groth16 verifier ≈`.
    - `cost --system plonk --public-inputs 1` exits 1 with the message.
    - `cost --system groth16` exits 2.
    - `cost multiplier.circom --system groth16` exits 0 (skip if no circom).
    - `breakdown --help` and `cost --help` exit 0.
    - All existing breakdown CLI tests still pass unchanged after the dispatcher refactor.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/cost.test.ts packages/cli/test/run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `cost/index.ts`. Move breakdown into `commands/breakdown.ts` and the shared helpers into `args.ts`, then add `commands/cost.ts`. `run.ts` reads the first positional to pick the command.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Add a decisions.md entry: the formula sources, why the result is a range, why plonk is rejected until it is measured (Foundry measurement is week 3), and that n counts outputs too. Commit `feat: add verifier gas estimate and cost command`.

### Task 6: Diff two analyses (core)

**Files:**
- Create: `packages/core/src/diff/index.ts`
- Test: `packages/core/test/diff.test.ts` (hand-built `Analysis` objects; no circom)

**Interfaces:**
- Consumes: `Analysis`, `CircuitTotals` (breakdown); `groupTemplates(analysis, "name")` (Task 3).
- Produces:
  ```ts
  export interface DiffSide { instances: number; self: number; cumulative: number; nonLinear: number }
  export interface DiffRow {
    key: string;               // instance path, or template name
    depth: number | null;      // null for template rows
    status: "added" | "removed" | "changed";
    before: DiffSide | null; after: DiffSide | null;
    deltaNonLinear: number;    // after.nonLinear - before.nonLinear (missing side counts as 0)
    delta: number;             // same for cumulative
  }
  export interface DiffResult {
    summary: string; attribution: "heuristic"; optimization: Optimization; groupBy: "instance" | "template";
    before: { source: string; totals: CircuitTotals }; after: { source: string; totals: CircuitTotals };
    totalDelta: { constraints: number; nonLinear: number; constraintsPercent: number | null; nonLinearPercent: number | null };
    rows: DiffRow[]; truncated: boolean; omittedRows: number;
  }
  export interface DiffOptions { topN?: number; maxDepth?: number; groupBy?: "instance" | "template" }
  export function diffAnalyses(before: Analysis, after: Analysis, opts?: DiffOptions): DiffResult;
  ```

**Rules:**
- Instance rows match by path, within `maxDepth` (default 3). Template rows match by name, using `groupTemplates(·, "name")`, because ids are not stable between compiles.
- A row exists only when the component is added or removed, or when any of `self`, `cumulative` or `nonLinear` differs. `instances` is 1 for instance rows.
- Rank by `|deltaNonLinear|` desc, then `|delta|` desc, then depth asc (null last), then key. Default `topN` is 15.
- Percents are `delta / before * 100`, one decimal, and `null` when `before` is 0.
- Different `optimization` on the two sides throws `CircomLensError("cannot diff an O0 analysis against an O1 analysis; compile both at the same level")`.
- Summary: `non-linear 120 → 98 (−22, −18.3%); total 400 → 350 (−50, −12.5%) at O0; biggest change: main.hasher (−20 non-linear) [heuristic attribution]`. The biggest change is the top row other than `main`. With no changed rows, the summary is `no constraint changes (120 non-linear, 400 total) at O0 [heuristic attribution]`. Signs use `+`/`−` (U+2212).

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `"reports the exact total delta and percents"`
  - `"omits unchanged components"`
  - `"a moved component shows as removed plus added and totals stay exact"`: `main.a.h` becomes `main.b.h`.
  - `"ranks by non-linear delta before total delta"`
  - `"truncates to topN and maxDepth and reports omittedRows"`
  - `"template mode matches by name and reports instance counts"`
  - `"rejects analyses at different optimization levels"`
  - `"percent is null when the before side is 0"`
  - `"summary for identical analyses says no constraint changes"`
- [ ] **Step 2:** Run `npx vitest run packages/core/test/diff.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `diffAnalyses`. Export it and its types from `packages/core/src/index.ts`.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): diff two circuit analyses by instance or template`.

### Task 7: Git ref materialization and `compareCircuits` (core)

**Files:**
- Create: `packages/core/src/git/index.ts`
- Modify: `packages/core/src/diff/index.ts` (add `compareCircuits`), `packages/core/src/errors.ts` (`GitRefError`), `packages/core/src/index.ts`
- Test: `packages/core/test/git.test.ts` (temp git repos, skipped without git), `packages/core/test/diff.test.ts` (live compare, skipped without circom)

**Interfaces:**
- Produces:
  ```ts
  export class GitRefError extends CircomLensError {}
  export interface Materialized { source: string; includeDirs: string[]; label: string; cleanup(): Promise<void> }
  export async function materializeAtRef(opts: { source: string; ref: string; includeDirs?: readonly string[] }): Promise<Materialized>;

  export type CompareOptions = {
    after: string; optimization?: Optimization; includeDirs?: readonly string[];
    env?: Readonly<Record<string, string | undefined>>;
  } & DiffOptions & ({ before: string; gitRef?: never } | { gitRef: string; before?: never });
  export async function compareCircuits(opts: CompareOptions): Promise<DiffResult>;
  ```

**`materializeAtRef` steps.** Every call is `execFile`:
1. Reject a ref that is empty or starts with `-`, with `GitRefError`.
2. Take `realpath(source)`. Get the repo root from `git -C <dir> rev-parse --show-toplevel`. Failure → `GitRefError("<file> is not inside a git repository")`.
3. Resolve the commit with `git -C <root> rev-parse --verify --quiet --end-of-options <ref>^{commit}`. Failure → `GitRefError("unknown git ref \"<ref>\"")`.
4. Check `git -C <root> cat-file -e <sha>:<rel>`. Failure → `GitRefError("<rel> does not exist at <ref>")`.
5. Make a temp dir. Run `git -C <root> archive --format=tar -o <tmp>/tree.tar <sha>`, then `tar -xf <tmp>/tree.tar -C <tmp>/tree`.
6. Return `source = <tmp>/tree/<rel>` and `label = "<rel>@<ref>"`.
7. Remap each include dir inside the root to `<tmp>/tree/<relative>` when that path exists. Leave other dirs unchanged; for example, `node_modules` is not in git.
8. `cleanup` removes the temp dir. If any step after `mkdtemp` fails, clean up before rethrowing.

**`compareCircuits`:**
- Analyze both sides at the same optimization (default O0). Always clean up in `finally`.
- Set `before.source` to the label, or the resolved path, and `after.source` to the resolved path.
- Return `diffAnalyses(...)`.

Steps:

- [ ] **Step 1: Write the failing tests.** `git.test.ts` builds a temp repo under a directory named `repo with space İ`. It commits `c.circom`, then edits the working copy.
  - `"materializes the committed version, not the working copy"`
  - `"rejects a ref starting with '-'"`: use `--output=/tmp/x`, and assert that no such file is created.
  - `"unknown ref"`
  - `"file missing at ref"`
  - `"not a git repo"`: a temp dir outside any repo.
  - `"remaps an include dir inside the repo and keeps one outside"`
  - `"cleanup removes the temp dir"`

  `diff.test.ts` (live): `compareCircuits` on `multiplier.circom` vs `nested.circom` gives a non-zero exact total delta. `compareCircuits({after, gitRef: "HEAD"})` in a temp repo, after adding a constraint to the working copy, gives `totalDelta.constraints > 0` and `before.source` ending in `@HEAD`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/git.test.ts packages/core/test/diff.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Add a decisions.md entry. Cover `git archive` versus a worktree (no repo state changes, and `export-ignore` caveat) and the include dir remapping rule. Commit `feat(core): compare a circuit against a git ref`.

### Task 8: `diff` command (CLI)

**Files:**
- Create: `packages/cli/src/commands/diff.ts`
- Modify: `packages/cli/src/run.ts` (register the command), `packages/cli/src/format.ts`
- Test: `packages/cli/test/run.test.ts`

**Interfaces:**
- Consumes: `compareCircuits`, `DiffResult` (Task 7); the command module shape and `args.ts` (Task 5).
- Produces: `formatDiffTable(result: DiffResult): string`

Usage:
- `circom-lens diff <before.circom> <after.circom> [options]`
- `circom-lens diff <file.circom> --ref <git-ref> [options]`
- Options: `--O0|--O1|--O2`, `--top N`, `--depth N`, `--by instance|template`, `-l DIR`, `--json`.
- One positional plus `--ref`, or two positionals without it. Anything else exits 2.

The table:
- Header: `COMPONENT  NL BEFORE  NL AFTER  Δ NL  Δ TOTAL  STATUS`. The first column header is `TEMPLATE` under `--by template`.
- Rows are in rank order, with no indentation. Missing sides show `-`. Deltas are signed (`+5`, `−3`, `0`). STATUS is `added`, `removed`, or empty.
- Then the summary, the truncation line (as in breakdown), and the footer `Attribution is heuristic; deltas compare the same optimization level on both sides.`

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `diff a.circom` exits 2. So do `diff a b c` and `diff a b --ref HEAD`.
  - `diff multiplier.circom nested.circom` exits 0 and prints the header and the summary line starting `non-linear`. Skip without circom.
  - `--json` gives `groupBy === "instance"`.
  - `--ref` with a bad ref exits 1 with `unknown git ref`.
- [ ] **Step 2:** Run `npx vitest run packages/cli/test/run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the command and the formatter.
- [ ] **Step 4:** Run `npm run build && npm test && npm run typecheck`. Then smoke-test by running `node packages/cli/dist/main.js diff packages/core/test/fixtures/circom/templates.circom --ref HEAD`, which should print `no constraint changes`.
- [ ] **Step 5:** Commit `feat(cli): add diff command`.

---

After Task 8, a fresh reviewer subagent on the most capable model reviews the whole branch. Critical and Important findings are fixed red→green; Minor ones are reported as deferred. Then `superpowers:finishing-a-development-branch` runs.
