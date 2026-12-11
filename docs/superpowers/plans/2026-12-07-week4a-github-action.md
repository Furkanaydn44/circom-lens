# Week 4a: GitHub Action (sticky constraint-diff PR comment) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GitHub Action, `uses: Furkanaydn44/circom-lens@<ref>`, that diffs each configured circuit against the pull request's base commit. It posts one sticky PR comment (for example "MiMCSponge −28380 non-linear, total −81.1%"), writes the same report to the job summary, and can fail the job when constraints grow past a threshold.

**Architecture:**
- New private workspace package `packages/action`. It is a thin adapter over core's `compareCircuits({ after, gitRef })`, like cli and mcp.
- tsup bundles it, with core inlined, into one committed file, `packages/action/dist/index.js`. The root `action.yml` runs that file with `node24`.
- No runtime dependencies. Inputs, outputs, the job summary, annotations and the GitHub REST calls are small helpers over `process.env`, files and `fetch`. There is no `@actions/*`.

**Tech Stack:** Node 22 locally / node24 on runners, TypeScript 7, vitest 5, tsup 9, circom 2.2.3, GitHub Actions + REST API.

**Spec:** `CLAUDE.md` §8 ("v1.1: GitHub Action that runs `diff` against the PR base and posts a sticky comment ('Poseidon: +70 constraints, total +8%'). This is the star-magnet feature; design core APIs so it's trivial.") and §12. The user said "start" on 2026-12-07 after the recommendation to do the Action first.

## Global Constraints

- Code, comments, commits and docs in English; conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `core` gets no GitHub-specific code. Everything GitHub-specific lives in `packages/action`.
- No new dependencies, runtime or dev; tsup is already present.
- External binaries (`git`, `circom`) run through `execFile` with argument arrays only. Paths from inputs are resolved inside `GITHUB_WORKSPACE` and must stay inside it.
- Output is bounded: at most `top` rows per circuit (default 10), at most 20 circuits, and a comment body under 60 000 characters (GitHub's limit is 65 536), truncated with a note.
- Non-linear constraints are the headline metric; every report says the attribution is heuristic and names the optimization level.
- Never claim verifier gas changes with constraints. The report mentions no gas at all.
- `packages/action` is private (never published to npm). Its bundle is committed, and CI fails if the committed bundle differs from a fresh build.

## Review Focus

1. **Fork PRs.** On `pull_request` from a fork, `GITHUB_TOKEN` is read-only, and posting a comment returns 403. The action must still write the job summary, emit a warning that says why, and not fail. Task 4 tests the 403 path. The docs must say "use `pull_request`, never `pull_request_target`", because the action compiles PR code.
2. **A circuit that does not exist at the base commit** (added in this PR) must show as "new circuit" with its totals, not as an error (Task 5).
3. **Base commit not fetched.** `actions/checkout` defaults to depth 1. The action must fetch the base SHA itself, or fail with the fix spelled out ("set fetch-depth: 0") (Task 5).
4. **Sticky comment identity.** Updating must find this action's own earlier comment by a hidden marker and never edit someone else's comment. With two workflows or two circuit sets, the marker includes an optional `comment-id` input (Task 4).
5. **Injection through report text.** Template names and paths come from PR code and land in Markdown and in `::warning::` workflow commands. Escape `|`, newlines, `<` and backticks in table cells. Encode `%`, `\r` and `\n` in workflow command messages (Tasks 2 and 3).

---

### Task 1: `packages/action` scaffold, `action.yml`, input parsing

**Files:**
- Create: `packages/action/package.json`
  - `"name": "circom-lens-action"`, `"private": true`, `"type": "module"`, `"scripts": { "build": "tsup" }`, engines `>=22`, license MIT.
- Create: `packages/action/tsconfig.json`, `packages/action/tsconfig.test.json`, mirroring `packages/mcp`.
- Create: `packages/action/tsup.config.ts`, as in cli but with `entry: { index: "src/main.ts" }` and `noExternal: [/.*/]` (everything inlined).
- Create: `packages/action/src/inputs.ts`, `packages/action/src/main.ts` (a stub that calls `run()` from Task 5; until then it reads the inputs and exits 0).
- Create: `action.yml` at the repo root.
- Modify: root `package.json`:
  - `build` adds `-w circom-lens-action`
  - `typecheck` adds `tsc -p packages/action/tsconfig.test.json`
- Modify: `.gitignore`: add `!packages/action/dist/`.
- Test: `packages/action/test/inputs.test.ts`

**Interfaces (produces):**

```ts
export interface ActionInputs {
  circuits: string[];          // workspace-relative .circom paths, 1..20
  includeDirs: string[];
  optimization: Optimization;  // "O0" | "O1" | "O2"
  groupBy: "template" | "instance";
  top: number;                 // 1..50
  baseRef: string | null;      // explicit override; null = from the PR event
  comment: boolean;
  commentId: string;           // "" by default; part of the sticky marker
  failOnIncreasePercent: number | null;
  token: string;
}
export class InputError extends Error {}
export function readInputs(env: Readonly<Record<string, string | undefined>>): ActionInputs;
```

Inputs come from `INPUT_<NAME>`, with the name upper-cased and spaces turned into `_`, as the runner sets them; hyphens stay.

`action.yml` inputs and defaults:

| input | default |
|---|---|
| `circuits` | required, newline-separated |
| `include-dirs` | `""` |
| `optimization` | `O0` |
| `group-by` | `template` |
| `top` | `10` |
| `base-ref` | `""` |
| `comment` | `true` |
| `comment-id` | `""` |
| `fail-on-increase-percent` | `""` |
| `github-token` | `${{ github.token }}` |

Outputs: `report` (the Markdown) and `max-non-linear-percent` (the largest non-linear % change, empty if none). `runs: { using: node24, main: packages/action/dist/index.js }`. `branding: { icon: bar-chart-2, color: purple }`.

- [ ] **Step 1: Failing tests**
  - `readInputs` parses the multiline `circuits` and `include-dirs`, trimming and dropping blank lines and `#` comments.
  - Defaults apply when inputs are empty.
  - Each of these throws `InputError` with the input's name in the message:
    - `optimization: "O3"`
    - `top: "0"`, `top: "51"`, `top: "x"`
    - 21 circuits
    - zero circuits
    - `fail-on-increase-percent: "-1"`
  - `comment: "false"` gives `false`; anything other than `true`/`false` (case-insensitive) throws.
- [ ] **Step 2:** Run `npx vitest run packages/action/test/inputs.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the scaffold and `readInputs`.
- [ ] **Step 4:** Run `npm run build && npm run typecheck && npx vitest run packages/action`. Expected: PASS; `packages/action/dist/index.js` exists.
- [ ] **Step 5:** Commit: `feat(action): scaffold the GitHub Action package and its inputs`.

---

### Task 2: Runner plumbing (`github.ts`)

**Files:** Create `packages/action/src/github.ts`. Test: `packages/action/test/github.test.ts`.

**Interfaces (produces):**

```ts
export interface PullRequestContext { owner: string; repo: string; number: number; baseSha: string; headSha: string }
/** From GITHUB_EVENT_NAME + the JSON at GITHUB_EVENT_PATH; null when not a pull_request(_target) event. */
export function readPullRequest(env: Env): Promise<PullRequestContext | null>;
export function workflowCommand(kind: "error" | "warning" | "notice", message: string): string; // "::warning::<escaped>"
export function setOutput(env: Env, name: string, value: string): Promise<void>;   // appends to GITHUB_OUTPUT, heredoc with a random delimiter
export function appendSummary(env: Env, markdown: string): Promise<void>;          // appends to GITHUB_STEP_SUMMARY
type Env = Readonly<Record<string, string | undefined>>;
```

- [ ] **Step 1: Failing tests** (temp files as `GITHUB_EVENT_PATH`, `GITHUB_OUTPUT` and `GITHUB_STEP_SUMMARY`):
  - A `pull_request` event gives owner, repo, number, base and head SHA. A `push` event gives `null`.
  - `workflowCommand("warning", "50% done\r\nnext")` is `"::warning::50%25 done%0D%0Anext"`.
  - `setOutput` writes `name<<DELIM\nvalue\nDELIM\n`, and the delimiter does not occur in the value.
  - `appendSummary` appends; it does not overwrite.
  - If `GITHUB_OUTPUT` is unset, `setOutput` is a no-op, so the action can run locally.
- [ ] **Step 2:** Run `npx vitest run packages/action/test/github.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(action): read the PR event and write outputs, summary and annotations`.

---

### Task 3: Markdown report (`markdown.ts`)

**Files:** Create `packages/action/src/markdown.ts`. Test: `packages/action/test/markdown.test.ts`.

**Interfaces (produces):**

```ts
export type CircuitReport =
  | { path: string; kind: "diff"; diff: DiffResult }
  | { path: string; kind: "new"; totals: CircuitTotals }
  | { path: string; kind: "error"; message: string };
export const MARKER_PREFIX = "<!-- circom-lens-action";
export function marker(commentId: string): string; // "<!-- circom-lens-action -->" or "<!-- circom-lens-action:<id> -->"
export function renderReport(reports: CircuitReport[], opts: { commentId: string; baseSha: string; headSha: string; maxLength?: number }): string;
```

Layout:
1. The marker.
2. `### circom-lens: constraint changes`.
3. One line per circuit, at most 20: path, then `non-linear A → B (±Δ, ±p%)` or "no change", "new circuit (N non-linear)", or "⚠️ could not analyze: <message>".
4. For each changed circuit, a `<details>` block whose summary is that line. Inside it, a table with the CLI's diff columns (`TEMPLATE`/`COMPONENT`, `NL before`, `NL after`, `Δ NL`, `Δ total`, `status`), at most `top` rows (the diff is already bounded), plus "N more changed rows not shown".
5. Footer: "Compared `<base7>` → `<head7>` at O0. Attribution is heuristic. [circom-lens](https://github.com/Furkanaydn44/circom-lens)".

Numbers use U+2212 for minus, as in the CLI.

- [ ] **Step 1: Failing tests**
  - A two-row template diff renders the expected Markdown exactly (inline snapshot; build the `DiffResult` with `diffAnalyses` on two small `Analysis` objects from `packages/core/test/helpers`).
  - "new" and "error" lines render.
  - A template name containing `a|b<c>` and a backtick renders escaped in the cell (`a\|b&lt;c&gt;`, the backtick as `&#96;`).
  - A report longer than `maxLength` is cut at a whole line and ends with "_Report truncated (N circuits not shown)._"
  - The body always starts with `marker(commentId)`.
- [ ] **Step 2:** Run `npx vitest run packages/action/test/markdown.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(action): render the constraint diff as a Markdown report`.

---

### Task 4: Sticky PR comment (`comment.ts`)

**Files:** Create `packages/action/src/comment.ts`. Test: `packages/action/test/comment.test.ts`, with a real local `node:http` server that stands in for the API at `GITHUB_API_URL`.

**Interfaces (produces):**

```ts
export type CommentOutcome = { kind: "created" | "updated"; url: string } | { kind: "skipped"; reason: string };
export function upsertComment(opts: {
  apiUrl: string; token: string; pr: PullRequestContext; body: string; marker: string;
}): Promise<CommentOutcome>;
```

Behaviour:
- `GET /repos/{o}/{r}/issues/{n}/comments?per_page=100&page=k`, for up to 10 pages. Find the first comment whose body starts with `marker`. Then either `PATCH /repos/{o}/{r}/issues/comments/{id}` or `POST` a new one.
- Send the headers `Authorization: Bearer`, `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`.
- A 403 or 404 on write returns `skipped`, with "the token cannot write comments (a pull request from a fork?); the report is in the job summary". Any other non-2xx throws, with the status and the first 200 characters of the body.

- [ ] **Step 1: Failing tests** against the local server:
  - No existing comment → POST, returns `created`.
  - A matching marker on page 2 → PATCH of that id, returns `updated`.
  - A comment with a different `comment-id` marker is not touched.
  - A comment from another user that only mentions the marker mid-body is not touched.
  - POST answering 403 → `skipped` with the fork reason.
  - A 500 throws with the status in the message.
- [ ] **Step 2:** Run `npx vitest run packages/action/test/comment.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with global `fetch`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(action): create or update one sticky PR comment`.

---

### Task 5: `run()`: base fetch, per-circuit diff, circom, threshold

**Files:** Create `packages/action/src/run.ts` and `packages/action/src/circom.ts`. Modify `packages/action/src/main.ts`. Test: `packages/action/test/run.test.ts` and `packages/action/test/circom.test.ts`.

**Interfaces:**
- Consumes:
  - `readInputs` (T1)
  - `readPullRequest`, `setOutput`, `appendSummary`, `workflowCommand` (T2)
  - `renderReport`, `marker` (T3)
  - `upsertComment` (T4)
  - core `compareCircuits`, `analyzeCircuit`, `CircomLensError`
- Produces:

```ts
export interface RunResult { reports: CircuitReport[]; failed: boolean; markdown: string }
export function run(env: Env, io?: { log(line: string): void }): Promise<RunResult>;
/** circom on PATH or CIRCOM_PATH; otherwise, on linux x64 only, download the pinned v2.2.3 release and check its sha256. */
export function ensureCircom(env: Env, opts?: { url?: string; sha256?: string; dir?: string }): Promise<string>; // returns the binary path
```

`run` behaviour:
1. Read the inputs.
2. Determine the base SHA: `baseRef`, or else the PR event's `baseSha`. With neither, fail with "not a pull_request event; set base-ref".
3. Ensure the base commit exists: `git cat-file -e <sha>^{commit}`. If that fails, run `git fetch --no-tags --depth=1 origin <sha>`. If that also fails, fail with "cannot fetch the base commit <sha>; use actions/checkout with fetch-depth: 0".
4. For each circuit, resolve it inside `GITHUB_WORKSPACE`; a path outside is an error report, not a crash.
   - If it is missing at base (`git cat-file -e <sha>:<repo-relative path>` fails): call `analyzeCircuit` and report it as "new".
   - Otherwise: `compareCircuits({ after, gitRef: sha, includeDirs, optimization, groupBy, topN: top, env: { ...env, CIRCOM_PATH } })`, reported as "diff".
   - A `CircomLensError` becomes an "error" report and also a `::error::` annotation.
5. Render the report. Write the summary and the outputs. When `comment` is on and a PR context exists, upsert the comment. A `skipped` outcome becomes a `::warning::`.
6. `failed` is true when:
   - any report is "error", or
   - `failOnIncreasePercent` is set and a circuit's `nonLinearPercent` exceeds it.

   `main.ts` sets `process.exitCode = 1` when `failed`, and prints `::error::` with the reason.

- [ ] **Step 1: Failing tests**
  - `circom.test.ts`:
    - `ensureCircom` returns `CIRCOM_PATH` when it is set.
    - With a local http server serving bytes whose sha256 does not match, it throws "checksum mismatch" and leaves no file behind.
    - With matching bytes it returns an executable path.
  - `run.test.ts`, skipped without circom 2.2.3 (reuse the golden test's probe pattern):
    - Build a temp git repo with two commits: base has `main.circom` with `Multiplier(2)`, head changes it to `Multiplier(3)` and adds `new.circom`. Set the env `INPUT_*`, `GITHUB_WORKSPACE`, a `pull_request` event file, and `GITHUB_OUTPUT`/`GITHUB_STEP_SUMMARY` temp files, with `INPUT_COMMENT=false`.
    - Assert:
      - the report has a diff for `main.circom` with a positive non-linear delta and a "new" entry for `new.circom`
      - the summary file contains the marker
      - `failed` is false
    - With `INPUT_FAIL-ON-INCREASE-PERCENT=1`, `failed` is true.
    - A circuit outside the workspace (`../x.circom`) gives an "error" report.
    - A depth-1 clone (`git clone --depth 1 file://…`) of the repo still works, which proves the base fetch.
- [ ] **Step 2:** Run `npx vitest run packages/action/test/run.test.ts packages/action/test/circom.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(action): diff each circuit against the PR base and report it`.

---

### Task 6: Bundle check, dogfood workflow, docs

**Files:**
- Modify `.github/workflows/ci.yml`: after `npm test`, run `npm run build && git diff --exit-code packages/action/dist`, with the message "rebuild and commit packages/action/dist".
- Create `.github/workflows/circuits.yml`:
  - `on: pull_request` (paths `examples/**`, `packages/**`, `action.yml`)
  - `permissions: { contents: read, pull-requests: write }`
  - steps: checkout (`fetch-depth: 0`), setup-node 22, `npm --prefix examples ci --ignore-scripts`, then `uses: ./` with `circuits` = the mixer's two entry files and the Semaphore main, and `include-dirs` = the ones from `examples/README.md`.
- Create `docs/github-action.md`:
  - usage snippet (`uses: Furkanaydn44/circom-lens@main` until the first tag)
  - the inputs and outputs table
  - permissions
  - the fork and `pull_request_target` warning
  - an example comment, copied from a real run
- Modify:
  - `README.md`: a short "In CI" section with the snippet and a link
  - `docs/decisions.md`: a 2026-12-07 entry (committed bundle, no `@actions/*`, the marker, fork behaviour, circom auto-install pinned to 2.2.3)
  - `CHANGELOG.md` (Unreleased: Added)
  - `CONTRIBUTING.md`: "rebuild `packages/action/dist` when changing the action or core"
- Commit `packages/action/dist/index.js`.

- [ ] **Step 1:** In CI, run the bundle-freshness check against a deliberately stale bundle. Locally: edit a string in `markdown.ts`, run `npm run build -w circom-lens-action`, restore `markdown.ts` without rebuilding, then `npm run build && git diff --exit-code packages/action/dist`. Expected: it passes after the rebuild (the check works in both directions). Ledger the evidence.
- [ ] **Step 2:** Write the workflows and docs. Commit them with the built bundle: `feat(action): bundle, dogfood workflow and docs`.
- [ ] **Step 3:** Push the branch and open a draft PR. The user approved draft PRs for CI on 2026-12-06 (week 3b); confirm again if unsure. The `circuits` workflow then runs on that PR. Expected:
  - CI is green.
  - The dogfood job posts one comment with the marker.
  - A second push updates that comment instead of adding another (check with `gh pr view --comments`).
  - Paste the real comment into `docs/github-action.md` as the example and commit that.
