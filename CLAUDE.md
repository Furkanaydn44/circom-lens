# CLAUDE.md — circom-lens

> Working name: `circom-lens` (placeholder, rename before first publish; check npm + GitHub availability).
> Origin: evolved from the "zk-gas-profiler" idea. Scope was narrowed on purpose (see "Decisions").

## 0. How to work with me

- Talk to the user in **Turkish**. Write **code, comments, commit messages, README and docs in English** (the project targets an international open-source audience).
- The user is a CS student (ZK/blockchain focus). Explain non-obvious cryptography or protocol choices briefly, skip basics.
- Main goal of the project: **a useful open-source GitHub tool that earns stars.** That means: zero-friction install, a great README with a demo GIF, honest scope, and real-world examples. Treat README/demo quality as first-class work, not an afterthought.
- Prefer small, reviewable steps. Ask before large refactors or adding dependencies.
- Dev machine: separate Ubuntu install (no WSL) with **limited disk space**. Avoid heavy toolchains/downloads (e.g. prefer a prebuilt `circom` binary over compiling from source with cargo; clean `node_modules` caches; don't vendor big circuits).

## 1. What this project is

An **MCP server + CLI** that gives AI agents (Claude Code, Cursor, Claude Desktop, etc.) a deterministic "constraint lens" for **Circom** circuits.

Existing Circom/ZK MCP servers mostly wrap `circom`/`snarkjs` commands or ask an LLM to audit code. None (as far as we found) analyze **cost**. This project fills that gap:

1. Compile a circuit and return structured results.
2. Break down constraints **per template/component** (the "flamegraph" data).
3. **Diff** two circuit versions (or git refs) and say where constraints changed.
4. Estimate on-chain verifier gas (from proof system + public input count).
5. (v2) Lightweight under-constrained signal heuristics, reusing ideas from the user's graduation project.

Core design principle: **tools are deterministic and return compact structured data; the AI host does the reasoning.** No LLM calls inside this server.

Typical agent loop: write circuit -> `constraint_breakdown` -> see Poseidon = 62% -> optimize -> `diff_circuits` -> confirm improvement.

## 2. Non-goals (do NOT build these)

- No Noir support: `noir-profiler` already exists and is official. Don't compete.
- No proof generation/trusted setup/verify wrappers (zkMCP already does that and it earns few stars).
- No LLM-based auditing inside the server.
- No claim that verifier gas scales with constraint count. **It does not** for Groth16/PLONK-family: gas depends mainly on proof system and number of public inputs. Constraint count affects proving time and memory, not verifier gas. Never write copy that implies otherwise.
- No browser UI in v1 beyond a static HTML/SVG flamegraph export.

## 3. Architecture

```
circom-lens/
  packages/
    core/        # pure TS library: no MCP, no CLI. All logic lives here.
      src/
        r1cs/    # binary .r1cs parser
        sym/     # .sym parser
        attribute/  # constraint -> component attribution
        tree/    # component tree + aggregation
        diff/    # compare two analyses
        cost/    # verifier gas estimation formulas
        circom/  # circom binary discovery + compile wrapper
    mcp/         # MCP server (stdio), thin layer over core
    cli/         # `circom-lens` CLI, thin layer over core (later: GitHub Action)
  examples/      # small circuits + expected outputs (also used in tests)
  docs/          # architecture notes, ADRs, heuristics explanation
  .github/workflows/
```

Rules:
- `core` has **no** dependency on MCP SDK or CLI libs. MCP/CLI are thin adapters.
- Everything user-facing returns **structured JSON + a one-line human summary**.
- Output must be **bounded** (top-N, truncation flags). Never dump whole constraint lists into an agent's context.

## 4. Tech stack

- Node.js >= 22 (Node 20 reached end-of-life in April 2026; vitest 5 also requires 22.12+), TypeScript (strict), ESM.
- `@modelcontextprotocol/sdk` + `zod` for tool schemas. **stdio transport** first.
- Tests: `vitest`. Lint/format: `eslint` + `prettier`. Build: `tsup` (or `tsc`).
- Package manager: `pnpm` workspaces (or npm workspaces if disk space is a concern).
- External binary: `circom` >= 2.1 (user-installed; detect via PATH or `CIRCOM_PATH`). If missing, return a clear, actionable error (install link), never a stack trace.
- Optional: `circomspect` (via `CIRCOMSPECT_PATH`) for the lint tool. Must degrade gracefully if absent.
- Keep runtime dependencies minimal. Write the r1cs/sym parsers ourselves (small, well-specified formats) instead of pulling heavy deps.

## 5. File formats (implementation notes)

**.r1cs (iden3 binary format)**, little-endian:
- Magic `r1cs`, version (u32), section count (u32), then sections (type u32, size u64, data).
- Section 1 = header: field element size, prime, nWires, nPubOut, nPubIn, nPrvIn, nLabels, mConstraints.
- Section 2 = constraints. Each constraint is three linear combinations A, B, C meaning `A*B - C = 0`; each LC is a list of `(wireId, coefficient)`.
- Section 3 = wire-to-label map.
- A constraint is **linear** if A or B is constant-only (or empty); **non-linear** otherwise. Report both counts (non-linear count drives proving cost most).
- Verify details against the official iden3 r1cs spec before coding; add parser tests with real compiled circuits.

**.sym**: lines `labelId,wireId,componentId,symbolName`, where `symbolName` is a dotted path like `main.hasher.in[0]`. The dotted prefix gives the component path.

Compile flags to use: `circom file.circom --r1cs --sym -o <tmpdir>` (add `--O0`/`--O1`/`--O2` as a parameter; default `--O0` for analysis, because it attributes most faithfully; `--O1`/`--O2` stay available to match production builds). **Non-linear constraints are the headline metric:** rank and compute percentages by them, because O1 mostly removes linear constraints and leaves non-linear counts close to O0's. Decided 2026-12-04, see `docs/decisions.md`.

## 6. Constraint -> component attribution (the hard part)

`.r1cs` has no source info. Heuristic:
1. Use `.sym` to map each wire to its owning component path (strip the last segment).
2. For each constraint, collect the owner components of all wires in A, B, C.
3. Attribute to the **deepest common owner** when signals are within one subtree; if they span siblings, attribute to the **parent that wires them together**. Document the exact rule in `docs/attribution.md` and keep it consistent.
4. Aggregate bottom-up into a tree: `self` constraints vs `cumulative`.
5. Group by **template name** too (e.g. 40 instances of `Num2Bits(254)`) since instance paths alone are noisy. Template names may need to be recovered from component naming or from parsing the `.circom` source; start with instance paths and add template grouping as a v1.1 improvement.

Caveats to surface in output/README (be honest):
- Attribution is **approximate**; `--O1/--O2` simplification removes/merges constraints and blurs attribution. `--O0` is most faithful.
- Wires removed by optimization won't appear. Report `optimization_level` in every result.

Always include a field like `"attribution": "heuristic", "optimization": "O0"` in results.

## 7. MCP tools (v1 spec)

All tools: zod-validated input, bounded output, errors returned as `isError` results with a short actionable message.

| Tool | Input | Output (summary) |
|---|---|---|
| `compile_circuit` | `path`, `optimization?` (O0/O1/O2), `include_dirs?` | success flag, totals (constraints, linear, non-linear, wires, public in/out, private in), parsed compiler errors/warnings with file:line when available |
| `constraint_breakdown` | `path`, `top_n?` (default 15), `optimization?`, `group_by?` (`instance`\|`template`) | ranked list: path/template, self, cumulative, percent of total; tree depth-limited; truncation flag |
| `diff_circuits` | `before_path`, `after_path` or `git_ref`, `top_n?` | total delta (abs, %), per-component deltas, added/removed components |
| `estimate_costs` | `proof_system` (`groth16`\|`plonk`\|`fflonk`), `public_inputs` (int), `curve?` | verifier gas estimate with formula + assumptions + confidence note |
| `lint_circuit` | `path` | circomspect findings normalized (severity, file, line, message); graceful error if circomspect missing |
| `find_under_constrained` (v2) | `path` | heuristic list of signals assigned with `<--` but never constrained; clearly labeled heuristic, **not** a proof of soundness |

Also expose:
- **Resources**: short cost reference for common circomlib templates (Poseidon, Num2Bits, LessThan, MiMC, SMT verifier...) with approximate constraint counts, generated from real compiles (not typed by hand).
- **Prompts**: `optimize-circuit` (workflow: breakdown -> propose -> diff -> verify) and `review-circuit-cost`.

### Gas estimation notes (`estimate_costs`)
Starting formulas (public-input based; **validate by deploying snarkjs-generated verifiers in Foundry before shipping**):
- Groth16 (BN254): ~207k + ~7.16k x public_inputs (another source gives ~181k + 6k x l; keep a range).
- FFLONK: ~200k + ~0.9k x public_inputs.
- Return a range and cite assumptions (EIP-1108 precompile costs, snarkjs-generated verifier). Plain PLONK/UltraHonk: only add after measuring.
- Tip to surface: hashing many public inputs into one reduces verifier gas.

## 8. CLI

`npx circom-lens breakdown path/to/main.circom`
`npx circom-lens diff before.circom after.circom`
`npx circom-lens cost --system groth16 --public-inputs 3`
- Pretty terminal table + `--json` flag + `--html flame.html` (self-contained flamegraph, no external requests).
- v1.1: GitHub Action that runs `diff` against the PR base and posts a sticky comment ("Poseidon: +70 constraints, total +8%"). This is the star-magnet feature; design core APIs so it's trivial.

## 9. Testing

- Unit tests for r1cs/sym parsers using small committed fixtures (compiled with pinned circom version; commit the `.r1cs`/`.sym` fixtures so CI doesn't need circom for parser tests).
- Golden tests: known circuits -> expected breakdown JSON.
- Sanity invariant: sum of per-component `self` constraints == total constraints. Fail loudly if not.
- Integration tests (CI with circom installed): compile `examples/*`, run tools end-to-end.
- MCP tests: spawn server over stdio, call each tool, assert schema + bounded size.
- Use `engineering:testing-strategy`-style thinking: parser correctness first, heuristics second, adapters last.

## 10. Conventions

- Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- Small PRs/commits, tests alongside code. No `any`; no silent catch.
- Errors: typed error classes in `core`, mapped to MCP `isError` / CLI exit codes in adapters.
- Never execute arbitrary shell strings; call `circom` with `execFile` and an args array. Validate and normalize paths; restrict file access to the working directory/configured root (path traversal matters for an MCP server).
- Use temp dirs for compile outputs; clean up.
- Semver. Keep a `CHANGELOG.md`.

## 11. Milestones

1. **Week 1:** monorepo scaffold, r1cs + sym parsers (+fixtures/tests), `compile_circuit`, `constraint_breakdown` (instance-level), CLI table output.
2. **Week 2:** MCP server adapter, `diff_circuits`, `estimate_costs`, template grouping, HTML flamegraph. Try it in Claude Code and Cursor.
3. **Week 3:** validate on real projects (e.g. Semaphore, zk-kit circuits, Tornado-style circuits), measure gas with Foundry, write README + demo GIF, `npm publish`, register in MCP directories.
4. **Later:** GitHub Action PR comments, `lint_circuit`, `find_under_constrained`, template cost reference resource.

## 12. Launch / star checklist

- [ ] Works with one command: `npx circom-lens ...` and a 3-line MCP config snippet for Claude Code / Cursor / Claude Desktop.
- [ ] README top: 15s demo GIF (agent optimizes a circuit, numbers drop), then install, then examples. "What it does / does not do" section (honesty builds trust).
- [ ] Before/after results on 2-3 real open-source circuits.
- [ ] Badges (npm, CI, license), MIT license, CONTRIBUTING, issue templates, "good first issue" labels.
- [ ] Topics: `circom`, `zero-knowledge`, `mcp`, `model-context-protocol`, `zk-snarks`, `developer-tools`.
- [ ] Launch posts: Show HN, r/ethdev, X (ZK community), PSE/zk-kit and Circom communities. Reply to every issue fast in the first weeks.
- [ ] Submit to MCP server directories/registries.

## 13. Decisions log

- Dropped Noir: official profiler exists.
- Dropped "gas flamegraph from constraints": verifier gas doesn't depend on constraint count; gas is a separate simple estimate.
- MCP-first (plus CLI) instead of CLI-only: rides the AI-agent tooling wave and differentiates from plain profilers.
- Deterministic analysis only; no LLM inside the server.
- Related prior art to keep in mind (don't duplicate): zkMCP (build/setup/prove/verify wrapper), zk-circuit-auditor-mcp (LLM audit), mcp-server-devtools (Circom compile + Circomspect), noir-mcp-server (docs search), noir-profiler.
