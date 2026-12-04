# Week 1: `.sym` → attribution → breakdown → CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx circom-lens breakdown file.circom` compiles a circuit and prints a bounded, per-component constraint table (or JSON).

**Architecture:** Everything lives in `packages/core` (pure TS, only `node:*` imports): `.sym` parser → component-instance index → constraint attribution (lowest common owner) → component tree → bounded breakdown. `packages/cli` is a thin adapter: argument parsing, table formatting, and mapping errors to exit codes. The `.r1cs` reader already exists (`packages/core/src/r1cs`).

**Tech Stack:** Node ≥ 22, TypeScript 7 (strict, ESM, `nodenext`), vitest 5, circom 2.2.3, snarkjs 0.7.6 (optional, tests only).

**Spec:** `CLAUDE.md` (§3 architecture, §5 file formats, §6 attribution, §7 `compile_circuit` / `constraint_breakdown`, §8 CLI, §9 testing). Decision log: `docs/decisions.md`.

## Global Constraints

- `core` has **no** dependency on MCP SDK or CLI libs; no new runtime dependencies at all this week (`node:util` `parseArgs` for the CLI).
- Every user-facing result: structured JSON + a one-line human summary; includes `"attribution": "heuristic"` and the optimization level.
- Output must be **bounded** (top-N, truncation flags). Never dump whole constraint lists.
- Default optimization `O1`; `O0` is offered as most faithful for attribution.
- Call `circom` with `execFile` and an args array. Never a shell string. Binary from `CIRCOM_PATH`, else `circom` on PATH.
- circom missing → a clear, actionable error (install link), never a stack trace.
- Compile into a temp dir and remove it afterwards.
- Typed error classes in `core` (subclasses of `CircomLensError`), mapped to exit codes in the CLI.
- Strict TS, no `any`, no silent `catch`.
- Code, comments and docs are in English.
- Conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Sanity invariant: the sum of per-component `self` constraints equals the total constraints. Fail loudly if not.

## Facts pinned by probing circom 2.2.3 (2026-12-04)

- `.sym` line: `labelId,wireId,componentId,name`. `wireId = -1` means the optimizer eliminated the signal. Label 0 (the constant one) is not listed.
- **`componentId` identifies a template instantiation (template + parameters), not a component instance.**
  - `main.sq[0].m` and `main.sq[1].m` share id 0.
  - `Bits(2)` has id 0 both at `main.b2` and at `main.w.inner`; `Bits(3)` has id 1.
  - Instance paths must therefore come from names. `componentId` is the future template-grouping key.
- Bus fields appear as extra path segments: `main.pt.x` is owned by `main`, and `main.ob.p.x` by `main.ob`.

## Review Focus

1. **circom absent or `CIRCOM_PATH` wrong:** `CircomNotFoundError` names the install URL and `CIRCOM_PATH`; the CLI exits 1 with no stack trace. Tests in Task 4 and Task 6.
2. **Paths with spaces and non-ASCII characters** (the author's machine has `~/İndirilenler/`) compile correctly. Test in Task 4.
3. **A circuit with zero constraints:** `percent` is `0`, never `NaN`, and the summary still reads sensibly. Test in Task 5.
4. **A missing `include`** (circomlib without `-l`): `CompileError` carries a diagnostic with the file and the line of the include; passing `-l` fixes it. Tests in Task 4.
5. **CRLF line endings in `.sym`:** names must not keep a trailing `\r`. Test in Task 1.

---

### Task 1: `.sym` parser and R1CS cross-check

**Files:**
- Create: `packages/core/src/sym/index.ts`
- Modify: `packages/core/src/errors.ts` (add `SymFormatError extends CircomLensError`), `packages/core/src/index.ts` (exports)
- Modify: `packages/core/test/fixtures/circom/regenerate.sh` (also build `--O2`)
- Test: `packages/core/test/sym.test.ts`

**Interfaces:**
- Consumes: `R1cs` (`header.nWires`, `header.nLabels`, `labelOf(wire)`).
- Produces:
  ```ts
  interface SymEntry { labelId: number; wireId: number | null; componentId: number; name: string }
  function parseSym(text: string): SymEntry[]                                   // throws SymFormatError
  function checkSymMatchesR1cs(r1cs: R1cs, entries: readonly SymEntry[]): void  // throws SymFormatError
  ```

- [ ] **Step 1: Write failing tests** (`sym.test.ts`)
  - `nested.O0.sym` parses to 7 entries; first is `{ labelId: 1, wireId: 1, componentId: 1, name: "main.out" }`.
  - `nested.O1.sym`: `main.m.a` has `wireId: null`.
  - `"1,1,0,main.c\r\n2,2,0,main.a\r\n"` gives names `["main.c", "main.a"]` (no `\r`). Blank lines are skipped.
  - Rejected with `SymFormatError`, message containing the line number (`line 2`):
    - 3 fields
    - a non-integer id
    - a duplicate labelId
    - `wireId < -1`
    - a negative labelId or componentId
    - an empty name
  - `checkSymMatchesR1cs` passes for every committed fixture (`multiplier`, `nested` × O0, O1, O2).
  - `checkSymMatchesR1cs` throws for:
    - labelId ≥ `nLabels` (`/label 9 >= nLabels/`)
    - wireId ≥ `nWires`
    - a label that disagrees with `r1cs.labelOf(wire)`
    - a wire in `1..nWires-1` with no name (`/without a name: 3/`)
- [ ] **Step 2: Run** `npx vitest run packages/core/test/sym.test.ts`. Expected: FAIL (module missing or stub throws).
- [ ] **Step 3: Implement** both functions in `src/sym/index.ts`.
  - Split each line on `,` with at most 4 parts, so a name may contain commas.
  - Trim a trailing `\r`.
  - Validation rules as in zk-analyzer `core/r1cs.py` (`parse_sym`, `check_sym_matches`).
- [ ] **Step 4: Run** `./packages/core/test/fixtures/circom/regenerate.sh && npx vitest run`. Expected: all pass. `npm run -s typecheck` is clean.
- [ ] **Step 5: Commit** `feat(core): add .sym parser with r1cs cross-check`.

### Task 2: Component instances and constraint attribution

**Files:**
- Create: `packages/core/src/attribute/index.ts`, `docs/attribution.md`
- Fixtures, already committed with this plan: `packages/core/test/fixtures/circom/arrays.circom` (component arrays, a nested component, a bus input on `main`, a bus-only template) and `params.circom` (the same template with two parameter sets, one of them nested under a wrapper). Run `regenerate.sh` to produce their `.r1cs` and `.sym` files.
- Test: `packages/core/test/attribute.test.ts`
- Modify: `docs/decisions.md` (componentId semantics; instance-path rules; known limitations)

**Interfaces:**
- Consumes: `SymEntry`, `R1cs.wires`, `R1cs.header.nConstraints`.
- Produces:
  ```ts
  const ROOT = "main";
  function splitPath(name: string): string[]   // "main.sq[0].in" -> ["main", "sq[0]", "in"]
  interface ComponentIndex {
    instances: ReadonlyMap<string, { templateId: number }>;  // instance path -> template instantiation id
    ownerOfWire(wire: number): string | undefined;           // undefined for wire 0 and for unnamed wires
  }
  function buildComponentIndex(entries: readonly SymEntry[]): ComponentIndex
  function attributeConstraints(r1cs: R1cs, index: ComponentIndex): string[]  // owner path per constraint
  ```

- [ ] **Step 1: Write failing tests**
  - `splitPath("main.sq[0].m.c")` → `["main", "sq[0]", "m", "c"]`.
  - `arrays.O0` instances, as `path → templateId`: `main` → 3, `main.ob` → 2, `main.sq[0]` → 1, `main.sq[0].m` → 0, `main.sq[1]` → 1, `main.sq[1].m` → 0. No `main.pt`, `main.ob.p` or `main.ob.q` entry.
  - `params.O0`: `main.b2` and `main.w.inner` both have templateId 0; `main.b3` has 1.
  - `attributeConstraints` gives:
    - `nested.O0`: `["main", "main", "main", "main.m"]`
    - `nested.O1`: `["main", "main"]` (documents the O1 blur)
  - A constraint touching only wire 0 is attributed to `"main"` (hand-built r1cs via `buildR1cs`).
- [ ] **Step 2: Run** `npx vitest run packages/core/test/attribute.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Instance-path algorithm (the tests do not determine it, so it is stated here):
  1. The candidate path of each entry is `parent(name)` (all segments but the last), tagged with the entry's `componentId`.
  2. **Bus inside an instance:** if candidate `C` has a proper prefix `D` that is a candidate with the same `componentId`, map `C` to the nearest such `D` (`main.pt` → `main`).
  3. **Bus-only template:** while `C ≠ "main"` and `parent(C)` is not a candidate path, map `C` to `parent(C)` (`main.ob.p`, `main.ob.q` → `main.ob`).
  4. Repeat 2 and 3 until nothing changes.

  The owner of a wire is its entry's final path. A constraint's owner is the **longest common segment prefix** of the owners of all named wires in A, B and C. Skip wire 0. With no named wires, the owner is `"main"`. Store owners per wire in an array indexed by wire id.

  Known limitation, to record in `docs/attribution.md`: a component with no signals of its own (a wrapper holding only subcomponents) would absorb its children's names under rule 3.
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass. `npm run -s typecheck` is clean.
- [ ] **Step 5: Commit** `feat(core): attribute constraints to component instances`.

### Task 3: Component tree aggregation

**Files:**
- Create: `packages/core/src/tree/index.ts`
- Modify: `packages/core/src/errors.ts` (add `InvariantError extends CircomLensError`)
- Test: `packages/core/test/tree.test.ts`

**Interfaces:**
- Consumes: `ComponentIndex`, the owners array from `attributeConstraints`, `R1cs.isLinear`.
- Produces:
  ```ts
  interface ComponentNode {
    path: string; depth: number;            // "main" has depth 0
    templateId: number | null;              // null for a path segment that is not an instance
    self: number; selfNonLinear: number;
    cumulative: number; cumulativeNonLinear: number;
    children: ComponentNode[];              // sorted: cumulative desc, then path asc
  }
  function buildTree(r1cs: R1cs, index: ComponentIndex, owners: readonly string[]): ComponentNode
  ```

- [ ] **Step 1: Write failing tests**
  - `nested.O0` root: `{ path: "main", self: 3, selfNonLinear: 0, cumulative: 4, cumulativeNonLinear: 1 }`. Its one child is `main.m`: `{ self: 1, selfNonLinear: 1, cumulative: 1, templateId: 0 }`.
  - `nested.O1`: `main.m` is present with `cumulative: 0`. Optimized-away components stay visible.
  - `arrays.O0`: the root's `cumulative` equals `nConstraints`, and the sum of `self` over all nodes equals `nConstraints`.
  - Children order: siblings with equal `cumulative` are sorted by path.
  - An owners array whose length ≠ `nConstraints` throws `InvariantError`.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/tree.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `buildTree`.
  - Create a node for every instance path and every prefix of one.
  - Add `self` from the owners.
  - Fold `cumulative` bottom-up.
  - Assert the invariant.
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass. `npm run -s typecheck` is clean.
- [ ] **Step 5: Commit** `feat(core): aggregate attributed constraints into a component tree`.

### Task 4: circom compile wrapper and diagnostics

**Files:**
- Create: `packages/core/src/circom/index.ts` (discovery, version, compile), `packages/core/src/circom/diagnostics.ts`
- Modify: `packages/core/src/errors.ts` (add `CircomNotFoundError`, `CircomVersionError`, `SourceFileError`, `CompileError`)
- Create fixtures in `test/fixtures/compile/`, not in `fixtures/circom/` (whose `regenerate.sh` compiles every `*.circom`): `broken.circom` (a syntax error on a known line), `uses-lib.circom` (it does `include "lib.circom";`), `lib/lib.circom`. Captured stderr goes in `test/fixtures/compile/stderr/*.txt`, recorded from real circom in Step 1.
- Test: `packages/core/test/diagnostics.test.ts` (pure), `packages/core/test/compile.test.ts` (`describe.skipIf(!hasCircom)`)

**Interfaces:**
- Produces:
  ```ts
  type Optimization = "O0" | "O1" | "O2";
  interface Diagnostic { severity: "error" | "warning"; code: string | null; message: string;
                         file: string | null; line: number | null; column: number | null }
  interface CompileOptions { source: string; optimization?: Optimization; includeDirs?: readonly string[];
                             env?: Readonly<Record<string, string | undefined>> }  // env defaults to process.env
  interface CompileOutput { r1cs: Uint8Array; sym: string; circomVersion: string;
                            optimization: Optimization; warnings: Diagnostic[] }
  function parseCircomDiagnostics(output: string): Diagnostic[]
  function compileCircuit(opts: CompileOptions): Promise<CompileOutput>
  class CompileError extends CircomLensError { readonly diagnostics: Diagnostic[] }
  ```

- [ ] **Step 1: Record stderr samples.** Run real circom on `broken.circom` and on `uses-lib.circom` (without `-l`), and on a circuit that triggers a warning, if one exists. Save the output verbatim as the fixtures.
- [ ] **Step 2: Write failing tests**
  - `parseCircomDiagnostics(brokenStderr)` contains `{ severity: "error", file: <ends with "broken.circom">, line: <the known line> }`.
  - ANSI escapes are stripped from the message.
  - Compile tests (skip without circom):
    - `nested.circom` at `O0` returns bytes whose `parseR1cs(...).header.nWires === 8`, a sym text starting with `1,1,1,main.out`, and `circomVersion: "2.2.3"`.
    - The default optimization is `"O1"` (`nWires === 6`).
    - `env: { CIRCOM_PATH: "/nonexistent/circom" }` → `CircomNotFoundError` whose message contains `https://docs.circom.io/getting-started/installation/` and `CIRCOM_PATH`.
    - A missing source → `SourceFileError`.
    - `broken.circom` → `CompileError` with ≥ 1 error diagnostic.
    - `uses-lib.circom` without `includeDirs` → `CompileError`; with `includeDirs: [<fixtures/compile>/lib]` it succeeds.
    - The source copied into `mkdtemp` + `"my İ dir/"` compiles.
- [ ] **Step 3: Run** `npx vitest run packages/core/test/diagnostics.test.ts packages/core/test/compile.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Binary: `env.CIRCOM_PATH ?? "circom"`.
  - Version: `circom --version` → parse `circom compiler X.Y.Z`. Anything below 2.1.0 → `CircomVersionError`. `ENOENT` → `CircomNotFoundError`.
  - Args: `[source, "--r1cs", "--sym", "--" + opt, "-o", tmp, ...includeDirs.flatMap(d => ["-l", d])]`.
  - Output files: `<basename>.r1cs` and `<basename>.sym`.
  - Remove `tmp` in a `finally`.
  - Parse diagnostics from stdout+stderr on failure (errors) and on success (warnings).
- [ ] **Step 5: Run** `npx vitest run`. Expected: all pass. `npm run -s typecheck` is clean.
- [ ] **Step 6: Commit** `feat(core): add circom discovery and compile wrapper with diagnostics`.

### Task 5: `constraintBreakdown`

**Files:**
- Create: `packages/core/src/breakdown/index.ts`
- Test: `packages/core/test/breakdown.test.ts`

**Interfaces:**
- Consumes: `compileCircuit`, `parseR1cs`, `parseSym`, `checkSymMatchesR1cs`, `buildComponentIndex`, `attributeConstraints`, `buildTree`.
- Produces:
  ```ts
  interface CircuitTotals { constraints: number; linear: number; nonLinear: number; wires: number;
                            publicOutputs: number; publicInputs: number; privateInputs: number; labels: number }
  interface Analysis { source: string; optimization: Optimization; circomVersion: string;
                       totals: CircuitTotals; tree: ComponentNode; warnings: Diagnostic[] }
  function analyzeCircuit(opts: CompileOptions): Promise<Analysis>
  interface BreakdownRow { path: string; depth: number; templateId: number | null;
                           self: number; cumulative: number; nonLinear: number;  // nonLinear = cumulativeNonLinear
                           percent: number }                                     // cumulative / total * 100, 1 decimal; 0 when total is 0
  interface BreakdownResult { summary: string; attribution: "heuristic"; optimization: Optimization;
                              circomVersion: string; totals: CircuitTotals; rows: BreakdownRow[];
                              truncated: boolean; omittedRows: number }
  function constraintBreakdown(analysis: Analysis, opts?: { topN?: number; maxDepth?: number }): BreakdownResult  // defaults 15, 3
  ```

- [ ] **Step 1: Write failing tests**
  - Pure tests on hand-built `Analysis` objects:
    - Rows include only nodes with `depth ≤ maxDepth`.
    - Rows are sorted by `cumulative` desc, then `depth` asc, then `path`.
    - At most `topN` rows. `omittedRows` = eligible-or-deeper nodes not shown; `truncated === omittedRows > 0`.
    - A zero-constraint circuit gives `percent: 0` and the summary `"0 constraints (0 non-linear) at O1; no subcomponents [heuristic attribution]"`.
  - Summary format, pinned: `` `${constraints} constraints (${nonLinear} non-linear) at ${opt}; largest component: ${path} (${percent}%) [heuristic attribution]` ``, where the largest component is the first non-root row.
  - Integration (skip without circom): `analyzeCircuit({ source: nested.circom, optimization: "O0" })` totals equal `{ constraints: 4, linear: 3, nonLinear: 1, wires: 8, publicOutputs: 1, publicInputs: 1, privateInputs: 1, labels: 8 }`.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/breakdown.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both functions. `analyzeCircuit` composes Tasks 1–4. `totals.linear` comes from `R1cs.isLinear`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass. `npm run -s typecheck` is clean.
- [ ] **Step 5: Commit** `feat(core): add bounded constraint breakdown`.

### Task 6: CLI `circom-lens breakdown`

**Files:**
- Create: `packages/cli/package.json` (name `circom-lens`, `bin: { "circom-lens": "./dist/main.js" }`, dependency `"@circom-lens/core": "0.0.0"`), `packages/cli/tsconfig.json` (references core), `packages/cli/tsconfig.test.json`, `packages/cli/src/main.ts` (shebang + `process.exitCode = await run(...)`), `packages/cli/src/run.ts`, `packages/cli/src/format.ts`
- Modify: root `package.json` (`build`: `tsc -b packages/core packages/cli`; `typecheck` covers both test configs), `vitest.config.ts` (alias `@circom-lens/core` → `packages/core/src/index.ts`)
- Test: `packages/cli/test/run.test.ts`

**Interfaces:**
- Consumes: `analyzeCircuit`, `constraintBreakdown`, `CircomLensError`.
- Produces:
  ```ts
  interface Io { stdout(text: string): void; stderr(text: string): void; env: Readonly<Record<string, string | undefined>> }
  function run(argv: readonly string[], io: Io): Promise<number>  // exit code
  function formatBreakdownTable(result: BreakdownResult): string
  ```
  Usage: `circom-lens breakdown <file.circom> [--O0|--O1|--O2] [--top N] [--depth N] [-l DIR]... [--json]`. Exit codes: 0 ok, 1 `CircomLensError` (message only), 2 usage error (usage text on stderr).

- [ ] **Step 1: Write failing tests**
  - `breakdown nested.circom --O0`: exit 0, and stdout contains a `main.m` row and the summary line.
  - `--json`: stdout parses to an object with `attribution: "heuristic"` and `rows.length ≤ 15`.
  - `--top 1`: one row, plus a line that says how many rows were omitted.
  - `frobnicate`: exit 2, and stderr contains `Usage:`.
  - `--top abc`: exit 2.
  - A missing file: exit 1, and stderr has no line matching `/^\s+at /`.
  - `env.CIRCOM_PATH = "/nonexistent/circom"`: exit 1, and stderr contains the install URL.
  - The table indents each row by 2 × depth and right-aligns the numbers.
- [ ] **Step 2: Run** `npx vitest run packages/cli`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `run` uses `node:util` `parseArgs` (`allowPositionals`).
  - Exactly one of `--O0`, `--O1`, `--O2`, default O1.
  - `--top` and `--depth` must be positive integers.
  - The table footer reads: `Attribution is heuristic; --O0 gives the most faithful per-component numbers.`
- [ ] **Step 4: Run** `npx vitest run && npm run -s typecheck && npm run -s build && node packages/cli/dist/main.js breakdown packages/core/test/fixtures/circom/arrays.circom --O0`. Expected: all pass, and the table prints with `main.sq[0]` and `main.sq[0].m` rows.
- [ ] **Step 5: Commit** `feat(cli): add breakdown command with table and JSON output`.
