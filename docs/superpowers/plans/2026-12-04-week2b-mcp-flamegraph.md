# Week 2b: MCP server and HTML flamegraph — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship two things:
- `circom-lens-mcp`, a stdio MCP server with four tools: `compile_circuit`, `constraint_breakdown`, `diff_circuits` and `estimate_costs`, plus two prompts.
- `circom-lens breakdown --html flame.html`, a self-contained flamegraph.

**Architecture:**
- `packages/mcp` is a new thin adapter over core. It does three things:
  - validates input with zod
  - confines every file the server reads to a root directory
  - maps errors to `isError` results
- Core gains three things the adapter needs: a circom timeout, a compile report, and the list of files a source scan read.
- The flamegraph renderer lives in core as a pure function (`Analysis` → HTML string), so the MCP server can reuse it later. The CLI only writes the file.

**Tech Stack:** Node ≥ 22, TypeScript 7, vitest 5, circom 2.2.3. `@modelcontextprotocol/sdk` 1.32.2 and `zod` 4.6.7 go in `packages/mcp` only.

**Spec:** `CLAUDE.md`, sections:
- §3: architecture, thin adapters, bounded output
- §7: MCP tools, prompts and resources
- §8: `--html` flamegraph
- §9: MCP tests
- §10: path restriction and `execFile`

Week 2a's decisions also apply (`docs/decisions.md`): the O0 default and non-linear constraints as the headline metric.

**Out of scope:**
- `lint_circuit` and `find_under_constrained` (later milestones)
- the template cost reference resource. It needs circomlib compiles, which is a "Later" item in §11.
- README and demo GIF (week 3)

## Global Constraints

- **Dependencies:** `core` and `cli` get no new dependencies, runtime or dev. `packages/mcp` adds only `@modelcontextprotocol/sdk@^1.32.2` and `zod@^4.6.7`. Use npm workspaces; the disk is small, so add nothing else.
- **Determinism:** no LLM calls inside the server. Tools return deterministic, structured data.
- **Bounded output:** every tool result is the core result's JSON plus its one-line `summary`. Inputs are capped: `top_n` ≤ 100, `max_depth` ≤ 10, `include_dirs` ≤ 20 entries, `public_inputs` ≤ 10 000. Diagnostics are capped at 10.
- **Errors:** zod validates tool input. Errors come back as `isError` results with a short, actionable message, never a stack trace. A non-`CircomLensError` is a bug: the server logs its stack to **stderr** and returns `internal error in circom-lens (please report): <message>`.
- **stdout belongs to the MCP protocol.** Nothing in `mcp` or `core` writes to stdout.
- **File access is confined to a root:** `CIRCOM_LENS_ROOT`, defaulting to the server's working directory.
  - Every path argument and every include dir resolves relative to the root and is checked after `realpath`.
  - Every file the circuit includes must also lie inside the root.
- **The gas copy must never imply that verifier gas depends on constraint count.**
- Strict TS, no `any`, no silent `catch`. English code and docs. Conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit per task on branch `week2b`. Add a `docs/decisions.md` entry whenever a task makes a design choice.

## Review Focus

1. **Escaping the root through the MCP server:**
   - `../x.circom`
   - an absolute path outside the root
   - a symlink inside the root that points outside
   - an `include "/abs/outside.circom"`
   - an include dir outside the root

   Each must give `isError`, and circom must never run. Tests in Tasks 2 and 3.
2. **circom hangs or takes too long.** The tool returns an `isError` timeout message within the configured time, and the *next* call on the same server still works. Tests in Tasks 1 and 3.
3. **A bug (non-`CircomLensError`) inside a tool handler.** It becomes an `isError` "internal error" result, the stack goes to stderr, the server keeps running, and stdout carries only protocol messages. Tests in Tasks 2 and 5.
4. **Output size on large circuits.** A circuit with hundreds of components still returns a small result: text under 20 000 characters with the default `top_n`. Test in Task 3.
5. **Hostile or huge input to the flamegraph:**
   - Component names containing `<`, `&` or quotes come out escaped. Template names come from source text.
   - A tree with tens of thousands of nodes is capped. The file stays loadable and says how much it left out.

   Test in Task 6.

---

### Task 1: Core support for the adapter: timeout, compile report, scanned files

**Files:**
- Modify: `packages/core/src/circom/index.ts` (add `timeoutMs`)
- Modify: `packages/core/src/breakdown/index.ts` (extract `totalsOf`; add `compileReport`)
- Modify: `packages/core/src/source/index.ts` (add `files`)
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/test/helpers/slow-circom.ts`, exporting `writeSlowCircom(dir: string): Promise<string>`. It writes the fake circom below, and Task 3 reuses it.
- Test: `packages/core/test/compile.test.ts`, `packages/core/test/breakdown.test.ts`, `packages/core/test/source.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // CompileOptions gains:
  /** Kill circom (and fail with CompileError) after this many ms; no limit when undefined. */
  timeoutMs?: number;

  // SourceScan gains:
  /** Real paths of every file scanned, entry file first. */
  files: string[];

  export interface CompileReport {
    summary: string;
    success: boolean;
    optimization: Optimization;
    circomVersion: string | null;   // null when compilation failed
    totals: CircuitTotals | null;   // null when compilation failed
    errors: Diagnostic[];           // at most 10
    warnings: Diagnostic[];         // at most 10
    omittedDiagnostics: number;
  }
  /** Compile and report totals or circom's diagnostics. A CompileError becomes success: false; every other CircomLensError is thrown. */
  export async function compileReport(opts: CompileOptions): Promise<CompileReport>;
  ```

**Timeout:**
- Pass `timeout: timeoutMs` and `killSignal: "SIGKILL"` to both `execFile` calls (`--version` and the compile).
- When the child was killed for the timeout (`err.killed`), reject with `CompileError(\`circom did not finish within ${timeoutMs} ms and was stopped\`, [])`.
- Validate first: a `timeoutMs` that is not a positive integer throws `RangeError`.

**Summary copy:**
- On success: `compiled at O0: 1 non-linear constraints (4 total), 8 wires, 1 public inputs, 1 public outputs, 1 private inputs; 0 warnings`.
- On failure: the `CompileError` message, for example `circom failed to compile /x/broken.circom: illegal expression (/x/broken.circom:6:5)`.

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `compile.test.ts`, `"stops circom after timeoutMs"`. Write a fake circom into a temp dir with mode 0o755:
    ```sh
    #!/bin/sh
    [ "$1" = "--version" ] && { echo "circom compiler 2.2.3"; exit 0; }
    sleep 5
    ```
    Call `compileCircuit({ source: NESTED, env: { CIRCOM_PATH: fake }, timeoutMs: 300 })`. It rejects with `CompileError` matching `/did not finish within 300 ms/`, in under 3 s of wall time.
  - `compile.test.ts`, `"rejects a non-positive timeoutMs"`: `timeoutMs: 0` throws `RangeError`.
  - `breakdown.test.ts` (skip without circom):
    - `compileReport` on `nested.circom` gives `success: true`, `totals.constraints` 4, and the exact summary above.
    - On `../compile/broken.circom` it gives `success: false`, `totals: null`, `circomVersion: null`, and `errors[0]` matching `{ code: "P1012", line: 6, column: 5 }`.
    - With `CIRCOM_PATH=/nonexistent` it **throws** `CircomNotFoundError`.
  - `source.test.ts`: `"lists every scanned file, entry first"`. For the include-chain tree, `files` is the real paths `[main, a, b]`, in visit order.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/compile.test.ts packages/core/test/breakdown.test.ts packages/core/test/source.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `totalsOf(r1cs: R1cs): CircuitTotals` is shared by `analyzeCircuit` and `compileReport`.
  - Pass `timeoutMs` through `analyzeCircuit` unchanged; it is part of `CompileOptions`.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): add compile timeout, compile report and scanned file list`.

### Task 2: MCP package, root guard, error mapping, `estimate_costs`

**Files:**
- Create in `packages/mcp/`:
  - `package.json`: name `circom-lens-mcp`, bin `{"circom-lens-mcp": "./dist/main.js"}`, deps `@circom-lens/core: 0.0.0`, `@modelcontextprotocol/sdk: ^1.32.2`, `zod: ^4.6.7`. Engines, license, `"type": "module"` and `files` are the same as the cli package.
  - `tsconfig.json`, `tsconfig.test.json` (mirror `packages/cli`)
  - `src/config.ts`, `src/paths.ts`, `src/result.ts`, `src/server.ts`, `src/tools/cost.ts`
- Modify: root `package.json`. `build` and `typecheck` include `packages/mcp`. Add `"pretest": "npm run build"`, so that Task 5's stdio test runs against fresh `dist`.
- Test: `packages/mcp/test/paths.test.ts`, `packages/mcp/test/server.test.ts`, `packages/mcp/test/result.test.ts`, `packages/mcp/test/helpers.ts`

**Interfaces:**
- Produces:
  ```ts
  // config.ts
  export interface ServerConfig { root: string; timeoutMs: number; env: Readonly<Record<string, string | undefined>> }
  /** root = realpath(env.CIRCOM_LENS_ROOT ?? cwd); timeoutMs = env.CIRCOM_LENS_TIMEOUT_MS ?? 120000 (integer >= 1000). Throws ConfigError. */
  export async function readConfig(env: Readonly<Record<string, string | undefined>>, cwd: string): Promise<ServerConfig>;
  export class ConfigError extends CircomLensError {}

  // paths.ts
  export class PathError extends CircomLensError {}
  /** Resolve `p` against root, realpath it, and require it inside root. `what` names the argument in messages. */
  export async function resolveInRoot(root: string, p: string, what: string): Promise<string>;
  /** resolveInRoot for the circuit and include dirs, then scanSource; every scanned file must be inside root. */
  export async function guardCircuit(config: ServerConfig, path: string, includeDirs: readonly string[]): Promise<{ source: string; includeDirs: string[] }>;

  // result.ts
  export type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
  /** content = [summary, compact JSON]; structuredContent = result. */
  export function ok(result: { summary: string }): ToolResult;
  /** CircomLensError -> its message plus up to 10 diagnostics as "file:line:col: severity[code]: message"; anything else -> stderr stack + "internal error in circom-lens (please report): <message>". */
  export function fail(err: unknown): ToolResult;
  /** Wrap a handler so every throw becomes fail(err). */
  export function guarded<A>(handler: (args: A) => Promise<ToolResult>): (args: A) => Promise<ToolResult>;

  // server.ts
  export function createServer(config: ServerConfig): McpServer; // name "circom-lens", version from package.json

  // test/helpers.ts
  export async function connect(config: ServerConfig): Promise<Client>; // InMemoryTransport.createLinkedPair()
  ```

**Messages** (exact):
- `PathError`, missing file: `no such file: <p> (resolved against <root>)`
- `PathError`, outside the root: `<what> <p> is outside the allowed root <root>; set CIRCOM_LENS_ROOT to widen it`
- `PathError`, include outside the root: `circuit <path> includes <file>, which is outside the allowed root <root>; set CIRCOM_LENS_ROOT to widen it`
- `ConfigError`: `CIRCOM_LENS_TIMEOUT_MS must be an integer >= 1000, got "<v>"`, and `CIRCOM_LENS_ROOT <v> does not exist`

**Tool `estimate_costs`:**
- Input:
  - `proof_system`: `z.enum(["groth16","fflonk","plonk"])`
  - `public_inputs`: `z.number().int().min(0).max(10000)`, described as "public signals: public inputs + public outputs"
  - `curve`: `z.literal("bn254").optional()`
- It returns `ok(estimateVerifierGas(...))`.
- Description: "Estimate on-chain verifier gas for a proof system and a number of public signals. Verifier gas does not depend on the constraint count."

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `paths.test.ts`:
    - A relative path inside the root resolves.
    - `../x.circom` → `PathError` matching `/is outside the allowed root/`.
    - An absolute path outside the root → the same.
    - A symlink inside the root pointing to a file outside → the same.
    - A missing file → `/no such file/`.
    - `guardCircuit` with a circuit containing `include "<abs path outside root>";` → `PathError` matching `/includes .* which is outside the allowed root/`.
    - `guardCircuit` with an include dir outside the root → `PathError`.
  - `readConfig`:
    - Defaults: `root === realpath(cwd)` and `timeoutMs === 120000`.
    - `CIRCOM_LENS_TIMEOUT_MS: "5"` → `ConfigError`.
  - `server.test.ts`:
    - `listTools()` names equal `["estimate_costs"]`. Task 3 and Task 4 extend this list.
    - `estimate_costs` groth16 with 3 inputs: `structuredContent.gas` is `{low: 199000, high: 228480}`, and `content[0].text` starts with `groth16 verifier ≈`.
    - plonk → `isError: true`, and the text contains `PLONK verifier gas has not been measured yet`.
    - `public_inputs: -1` → the call either rejects with an `McpError` (code InvalidParams) or returns `isError: true`. Assert whichever SDK 1.32 does, and record it in the ledger.
  - `result.test.ts`: `fail(new Error("boom"))` returns `isError` with text `internal error in circom-lens (please report): boom`, and writes the stack to stderr. Spy on `process.stderr.write` and assert that nothing goes to stdout.
- [ ] **Step 2:** Run `npm install`, then `npx vitest run packages/mcp`. Expected: FAIL (modules missing). If the SDK's API differs from `registerTool(name, {title, description, inputSchema}, handler)` / `InMemoryTransport.createLinkedPair()`, follow the installed `.d.ts` and record a ruling.
- [ ] **Step 3: Implement.**
  - Add `"@circom-lens/mcp"`-style aliasing only if vitest needs it. The core alias already exists.
  - `tsconfig.test.json` maps `@circom-lens/core` to core's source, as the cli does.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS. Check `du -sh node_modules` and note the growth in the ledger.
- [ ] **Step 5:** Add a decisions.md entry covering:
  - root confinement (what is checked, symlinks, includes)
  - the error mapping
  - why a separate package with its own bin: core and cli stay dependency-free

  Commit `feat(mcp): add MCP server package with root guard and estimate_costs`.

### Task 3: `compile_circuit` and `constraint_breakdown` tools

**Files:**
- Create: `packages/mcp/src/tools/compile.ts`, `packages/mcp/src/tools/breakdown.ts`
- Modify: `packages/mcp/src/server.ts`
- Test: `packages/mcp/test/server.test.ts`

**Interfaces:**
- Consumes: `guardCircuit`, `ok`, `guarded`, `ServerConfig` (Task 2); `compileReport` (Task 1); `analyzeCircuit`, `constraintBreakdown`, `templateBreakdown` (core).

Shared input fields (zod), with snake_case names as in CLAUDE.md §7:
- `path`: string, min 1
- `optimization`: `z.enum(["O0","O1","O2"]).default("O0")`
- `include_dirs`: `z.array(z.string().min(1)).max(20).default([])`

`constraint_breakdown` adds:
- `top_n`: int 1–100, default 15
- `max_depth`: int 0–10, default 3
- `group_by`: `z.enum(["instance","template"]).default("instance")`

Every call passes `timeoutMs: config.timeoutMs` and `env: config.env` to core.

Behaviour:
- **`compile_circuit`** returns `ok(compileReport(...))`. A circom compile error is a **successful** tool call with `success: false`, so the agent can read the diagnostics. Only path, config, timeout and not-found problems are `isError`.
- **`constraint_breakdown`** returns `ok(constraintBreakdown(...))` or `ok(templateBreakdown(...))`. A compile error here is `isError` with diagnostics.

Descriptions (exact):
- `compile_circuit`: "Compile a Circom circuit and return totals (constraints, non-linear, wires, public/private signals) or circom's errors with file:line. Defaults to --O0."
- `constraint_breakdown`: "Rank where a Circom circuit's constraints come from, per component instance or per template, with self and cumulative counts. Non-linear constraints are the headline metric; attribution is heuristic and most faithful at O0 (the default)."

Steps:

- [ ] **Step 1: Write the failing tests.** All are skipped without circom. They use a server whose `root` is the fixtures dir (`packages/core/test/fixtures`), so `circom/...` and `compile/...` are inside it.
  - `listTools()` names are `["compile_circuit", "constraint_breakdown", "estimate_costs"]`, sorted.
  - `compile_circuit {path: "circom/nested.circom"}` → not `isError`; `structuredContent` matches `{success: true, totals: {constraints: 4}}`.
  - `compile_circuit {path: "compile/broken.circom"}` → not `isError`; `success: false`; `errors[0].line` is 6.
  - `constraint_breakdown {path: "circom/nested.circom"}` → rows[0].path is `main`; `optimization: "O0"`; `attribution: "heuristic"`.
  - `constraint_breakdown {path: "circom/templates.circom", group_by: "template"}` → rows contain `template: "Mul"` with `instances: 4`.
  - `constraint_breakdown {path: "../../../../package.json"}` (the repo's root `package.json`, which exists) → `isError`; the text contains `outside the allowed root`.
  - `"a timeout is an isError result and the server keeps working"`:
    - `createServer({root, timeoutMs: 300, env: {CIRCOM_PATH: await writeSlowCircom(tmp)}})`, with the helper from Task 1.
    - `compile_circuit` → `isError` with `/did not finish within 300 ms/`.
    - A following `estimate_costs` call still succeeds.
  - `"results stay small for a circuit with hundreds of components"`:
    - Generate a temp circuit in a temp root: `template Leaf() { signal input a; signal output b; b <== a * a; }`, plus `component c[300]` in main chained through `Leaf`.
    - The `constraint_breakdown` text (both content blocks) totals under 20 000 characters; `rows.length` is 15; `truncated` is true.
- [ ] **Step 2:** Run `npx vitest run packages/mcp`. Expected: FAIL.
- [ ] **Step 3: Implement** both tools.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(mcp): add compile_circuit and constraint_breakdown tools`.

### Task 4: `diff_circuits` tool

**Files:**
- Create: `packages/mcp/src/tools/diff.ts`
- Modify: `packages/mcp/src/server.ts`
- Test: `packages/mcp/test/server.test.ts`

**Interfaces:**
- Consumes: `compareCircuits`, `CompareOptions` (core); `guardCircuit`, `resolveInRoot` (Task 2).

Input:
- `after_path`: string
- `before_path`: string, optional
- `git_ref`: string, optional, max length 200
- the shared `optimization`, `include_dirs`, `top_n`, `max_depth` and `group_by` from Task 3

Exactly one of `before_path` and `git_ref` must be given; otherwise return `isError` with `pass exactly one of before_path or git_ref`.

The guard:
- `guardCircuit` applies to `after_path`, and to `before_path` when it is given.
- With `git_ref`, the before side comes from the same repository's history. It is not checked file by file. Record this in decisions.md.

Description (exact): "Compare constraint counts between two Circom circuits, or between a circuit and its version at a git ref (branch, tag, commit). Returns total deltas and the components or templates that changed, ranked by non-linear delta."

Steps:

- [ ] **Step 1: Write the failing tests.** They are skipped without circom/git.
  - `listTools()` now has 4 names.
  - `diff_circuits {before_path: "circom/multiplier.circom", after_path: "circom/nested.circom"}` → `totalDelta.constraints` equals after minus before, and is not 0.
  - Temp repo as root, with one committed constraint added in the working copy: `diff_circuits {after_path: "c.circom", git_ref: "HEAD"}` → `totalDelta.constraints > 0`, and `before.source` is `c.circom@HEAD`.
  - Both `before_path` and `git_ref` given, or neither → `isError` with the exact message.
  - `git_ref: "--output=/tmp/x"` → `isError` matching `/invalid git ref/`.
  - `before_path` outside the root → `isError`.
- [ ] **Step 2:** Run `npx vitest run packages/mcp`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(mcp): add diff_circuits tool`.

### Task 5: Prompts, stdio entry point, MCP docs

**Files:**
- Create: `packages/mcp/src/prompts.ts`, `packages/mcp/src/main.ts`, `docs/mcp.md`
- Modify: `packages/mcp/src/server.ts`
- Test: `packages/mcp/test/server.test.ts`, `packages/mcp/test/stdio.test.ts`

**Interfaces:**
- Consumes: `createServer`, `readConfig` (Task 2).

**Prompts.** Both are registered with `registerPrompt`, and each returns one user message.

- **`optimize-circuit`**, args `{ path: string }`. Text:
  ```
  Optimize the constraint cost of the Circom circuit at <path>, using the circom-lens tools.
  1. Call constraint_breakdown on it twice: group_by "instance" and group_by "template". Non-linear constraints are the metric that matters most.
  2. Pick the one or two largest contributors and explain why they cost what they do.
  3. Propose a concrete change that keeps the circuit's behaviour (same constraints on the same signals), then make it.
  4. Call diff_circuits with after_path <path> and git_ref "HEAD" (or a saved copy as before_path) to confirm the change lowered the non-linear count.
  5. Report before/after numbers. Attribution is heuristic, and a lower count must not come from removing a constraint the circuit needs for soundness.
  ```
- **`review-circuit-cost`**, args `{ path: string, proof_system?: "groth16" | "fflonk" }`. Text:
  ```
  Review the cost of the Circom circuit at <path> with the circom-lens tools.
  1. Call compile_circuit, then constraint_breakdown (group_by "template").
  2. Call estimate_costs with proof_system <proof_system or "groth16"> and public_inputs = public inputs + public outputs from the compile totals.
  3. Summarize: total and non-linear constraints, the top templates, and the verifier gas range. Proving cost follows the constraint count, while verifier gas depends on the proof system and the number of public signals, not on constraints.
  ```

**`main.ts`:**
- Starts with `#!/usr/bin/env node`.
- Calls `readConfig(process.env, process.cwd())`. On a `ConfigError`, it prints `circom-lens-mcp: <message>` to stderr and exits 1.
- Then it runs `createServer` and connects a `StdioServerTransport`.

**`docs/mcp.md`** contains:
- install snippets:
  - Claude Code: `claude mcp add circom-lens -- npx -y circom-lens-mcp`
  - Cursor: a `.cursor/mcp.json` block
  - Claude Desktop: a `claude_desktop_config.json` block
- the env vars `CIRCOM_LENS_ROOT`, `CIRCOM_LENS_TIMEOUT_MS` and `CIRCOM_PATH`
- the tools and prompts table
- a "what it does not do" note: heuristic attribution, unvalidated gas, no proving

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `listPrompts()` names are `["optimize-circuit", "review-circuit-cost"]`.
  - `getPrompt("optimize-circuit", {path: "a.circom"})` returns text that contains `constraint_breakdown on it twice` and `a.circom`.
  - `stdio.test.ts` (built `dist`, skipped without circom):
    - Spawn `node packages/mcp/dist/main.js` through `StdioClientTransport` with `cwd` set to the fixtures dir.
    - `listTools` returns 4 tools.
    - `constraint_breakdown {path: "circom/nested.circom"}` succeeds.
    - `CIRCOM_LENS_TIMEOUT_MS=abc` makes the process exit with code 1, and its stderr contains `circom-lens-mcp: CIRCOM_LENS_TIMEOUT_MS`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Make `dist/main.js` executable: either a `postbuild` `chmod +x`, or rely on npm setting the bin mode on install. Record which in the ledger.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(mcp): add prompts, stdio entry point and setup docs`.

### Task 6: Flamegraph renderer (core)

**Files:**
- Create: `packages/core/src/flame/index.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/flame.test.ts` (hand-built `Analysis` objects, as in `diff.test.ts`)

**Interfaces:**
- Consumes: `Analysis`, `ComponentNode`, `templateLabel`, `constraintBreakdown` (for the header summary).
- Produces:
  ```ts
  export interface FlamegraphOptions { metric?: "nonLinear" | "total"; width?: number /* default 1200 */; maxRects?: number /* default 10000 */ }
  /** A self-contained HTML page: inline CSS and an inline SVG icicle chart; no scripts, no external URLs. */
  export function renderFlamegraph(analysis: Analysis, opts?: FlamegraphOptions): string;
  ```

**Layout:**
- An icicle chart: `main` is a full-width bar on top, and each depth is one 18 px row below.
- A node's width is its metric, `cumulativeNonLinear` or `cumulative`, divided by the root's, times `width`. Children are placed left to right, largest first.
- The default metric is `nonLinear`. It falls back to `total` when `totals.nonLinear === 0`.
- A node narrower than 0.5 px is not drawn, and neither are its descendants. The same applies once `maxRects` rects have been drawn, in breadth-first order. The footer then reads `<k> components too small or beyond the <maxRects> limit are not drawn.`
- Each rect has `data-path="<path>"` and a `<title>` that reads `<path> (<template>)\nnon-linear: <n> (<p>%)\ntotal: <t>\nself: <s>`.
- Labels are drawn only when the rect is ≥ 40 px wide. They are truncated at roughly 7 px per character with `…`.
- Fill color is a hue derived from a stable hash of the template label, so instances of one template share a color. CSS adapts to `prefers-color-scheme`.
- The header shows the breakdown summary line, plus `metric: non-linear | total`, `optimization`, `attribution: heuristic`.
- Everything from names or source is HTML-escaped (`& < > " '`).

Steps:

- [ ] **Step 1: Write the failing tests.**
  - `"draws main full width and children in proportion to non-linear"`: root 10 non-linear, children 5/3/2. The widths of `data-path="main.a"` etc. are 600/360/240, within 0.01.
  - `"falls back to total when nothing is non-linear"`
  - `"escapes names"`: a child path `main.<script>&"x"`. The output contains `&lt;script&gt;&amp;&quot;x&quot;` and no `<script`.
  - `"is self-contained"`: the output does not match `/<script|\b(?:src|href)\s*=|url\(|@import/`.
  - `"skips tiny nodes and caps rects, and says so"`: a tree with one big child and 20 000 children of 1 constraint each, out of 1 000 000. The number of `<rect` is at most `maxRects` (default), and the footer matches `/\d+ components too small or beyond the 10000 limit are not drawn/`.
  - `"same template, same color"`: two instances with one templateId have equal `fill` attributes.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/flame.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Add a decisions.md entry: icicle layout, the non-linear metric, no JS, the caps. Commit `feat(core): render a self-contained HTML flamegraph`.

### Task 7: `breakdown --html FILE` (CLI)

**Files:**
- Modify: `packages/cli/src/commands/breakdown.ts`
- Test: `packages/cli/test/run.test.ts`

**Interfaces:**
- Consumes: `renderFlamegraph` (Task 6).

Behaviour:
- `--html FILE` writes `renderFlamegraph(analysis)` to `resolve(FILE)`. It always draws the instance tree, also with `--by template`.
- Normal stdout output is unchanged, so `--json` stays pure JSON. It then prints `wrote flamegraph: <abs path>` to **stderr**.
- A write failure throws `CircomLensError(\`cannot write ${abs}: ${reason}\`)`, which exits 1.
- The usage text gets `  --html FILE          also write a self-contained HTML flamegraph`.

Steps:

- [ ] **Step 1: Write the failing tests.** They are skipped without circom.
  - `breakdown ARRAYS --html <tmp>/f.html` exits 0. The file starts with `<!doctype html>` and contains `data-path="main.sq[0]"`. stderr contains `wrote flamegraph:`.
  - With `--json`, stdout still parses as JSON.
  - `--html /nonexistent-dir/f.html` exits 1 with `cannot write`.
  - `--html` without a value exits 2.
- [ ] **Step 2:** Run `npx vitest run packages/cli/test/run.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Then smoke-test with `node packages/cli/dist/main.js breakdown packages/core/test/fixtures/circom/templates.circom --html /tmp/claude-1000/s/533002005730/scratchpad/flame.html` and open the file in the browser pane for a visual check.
- [ ] **Step 5:** Commit `feat(cli): add breakdown --html flamegraph export`.

---

After Task 7, a fresh reviewer subagent on the most capable model reviews the whole branch, with the Review Focus above. Critical and Important findings are fixed red→green; Minor ones are deferred. Then `superpowers:finishing-a-development-branch` runs.

A manual check for the user (CLAUDE.md §11, week 2): add the server to Claude Code (`claude mcp add circom-lens -- node <repo>/packages/mcp/dist/main.js`) and run the `optimize-circuit` prompt on a fixture.
