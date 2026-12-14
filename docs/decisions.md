# Decision log

Short records of design choices and why they were made. Newest last.

## 2026-12-04: Monorepo scaffold

- **npm workspaces**, not pnpm: pnpm is not installed on the dev machine and npm workspaces cover what we need.
- **Node >= 22.** Node 20 reached end-of-life in April 2026, and vitest 5 requires Node 22.12+.
- **Build with plain `tsc`** (TypeScript 7). No bundler until the CLI needs one.
- **Dev dependencies only:** `typescript`, `vitest`, `@types/node`. eslint and prettier come in a separate step.
- Tests live in `packages/<pkg>/test/`. `tsconfig.test.json` typechecks them, because vitest strips types without checking them.

## 2026-12-04: `.r1cs` reader (`packages/core/src/r1cs`)

The validation rules are ported from the author's earlier Python reader (zk-analyzer, `core/r1cs.py`). Source of the format: the iden3 `r1csfile` spec, `doc/r1cs_bin_format.md`.

- **Coefficients are skipped, never decoded.** Cost analysis only needs to know which wires each linear combination touches. Decoding every coefficient into a bigint would dominate time and memory on circuits with millions of constraints. Consequences:
  - We do not check that coefficients are reduced mod p.
  - We do not reject a wire that appears twice in one linear combination. With wire-id arrays a duplicate changes nothing for attribution; zk-analyzer rejected it only because a dict would silently merge the terms.
  - If a later feature needs coefficients (for example under-constrained heuristics), add a separate decoder rather than slowing this one down.
- **Compact storage:** all wire ids sit in one `Uint32Array`. Linear combination `k = 3 * constraint + {0,1,2}` spans `wires[offsets[k] .. offsets[k+1])`. `wires()` returns a view into this array, not a copy.
- **Strict structural validation.** The reader throws `R1csFormatError` on any of these:
  - bad magic or a version other than 1
  - a missing or duplicate section
  - a truncated file or trailing bytes
  - a section whose size field disagrees with its content
  - a wire id out of range
  - wire 0 not mapped to label 0
  - more public inputs and outputs than wires (private inputs are not counted, see below)
  - a field size that is not a positive multiple of 8

  A silently misread file would make every number we report wrong.
- **Sections may appear in any order.** The reader builds a section table first and parses the header before the other sections. Unknown section types, such as 4 and 5 (PLONK custom gates), are skipped as the spec requires.
- **64-bit fields** (section sizes, `nLabels`, labels) must fit in `Number.MAX_SAFE_INTEGER`; larger values are rejected. Labels are stored in a `Float64Array` for that reason.
- **Linearity:** a constraint is linear when A or B is empty or touches only wire 0. This matches CLAUDE.md §5.
- **Tests** cover four layers:
  - the iden3 spec's example file, byte for byte
  - hand-built files for every error path
  - committed circom 2.2.3 fixtures (`test/fixtures/circom/`, built at `--O0` and `--O1` by `regenerate.sh`)
  - a live cross-check against `snarkjs r1cs export json` when snarkjs is installed

  We checked that the cross-check catches a reader that swaps A and B.

### Observed in circom 2.2.3 `.sym` output (input for the `.sym` parser)

- Component ids do not follow depth: in `nested.circom`, `main` has id 1 and `main.m` has id 0. Attribution must use the dotted name paths, not assume an id order.
- At `--O1`, signals the optimizer removes have wire id `-1` (`main.m.a` and `main.m.b` in `nested`). Every remaining wire still has a name.

## 2026-12-04: Component instances and constraint attribution (`packages/core/src/attribute`)

Full rules: [attribution.md](attribution.md).

- **`.sym` componentId = template instantiation, not instance.** Probing circom 2.2.3 showed:
  - `main.sq[0].m` and `main.sq[1].m` share an id.
  - `Bits(2)` keeps one id at different depths, while `Bits(3)` gets another.

  Instance paths are therefore derived from signal names, and componentId becomes `templateId`, which will be the grouping key for template-level breakdowns.
- **Bus fields are folded into their owning instance** by two rules, "same template id as a prefix" and "parent is not a candidate". These cover a bus on an instance with other signals, and a template whose signals are all buses.
- **Lowest common owner.** A constraint is attributed to the longest common prefix of its wires' owners. This one rule covers both "inside a component" and "the parent wires its children together". Wire 0 is ignored, and a constraint with no named wires goes to `main`.
- **Implementation:** component paths are interned in a tree with parent and depth arrays, so each constraint costs one LCA walk per wire, not a string comparison.
- **Known limitation:** a wrapper component with no signals of its own absorbs its children's paths.

## 2026-12-04: Breakdown view and CLI

- **JSON rows are a ranked list,** sorted by cumulative count, then depth, then path, as CLAUDE.md §7 asks. **The terminal table shows the same rows in tree order,** with each component under its parent and siblings largest first. Indentation in ranked order made children look like they belonged to the row above them.
- **Top-N keeps the tree consistent:** a parent's count is never below its child's, and ties go to the shallower node. So every shown row's ancestors within `--depth` are shown too.
- **The summary's "largest component" comes from every node within the depth limit,** not just the shown rows, and must have at least one constraint. When the subcomponents have none (typical at O1/O2, where the optimizer rewrites their constraints in main's wires), the summary says so and points to O0.
- **CLI:** `node:util` `parseArgs`, no dependencies. Exit codes:
  - 0: success
  - 1: a `CircomLensError`. Only its message is printed, plus up to 10 circom diagnostics as `file:line:col: error[code]: message`.
  - 2: a usage error.

  Any other error is a bug and crashes with its stack. `--depth 0` is allowed and shows only `main`.
- **Tests import core's source** through a vitest alias, plus TS `paths` in `tsconfig.test.json`, so `npm test` needs no build step.

## 2026-12-04: Fixes from the whole-branch review

- **The r1cs header check counts public signals only.** circom's `--O1`/`--O2` can substitute away a private input (`echo.circom`: `d <== a`), leaving `nPrvIn` above the private-input wires actually present. The old check `1 + out + pubIn + prvIn <= nWires` rejected such valid circuits, including every zero-constraint circuit at O1. snarkjs accepts them.
- **The bus-folding rule "parent is not a candidate, so fold" was replaced.** It also folded real subcomponents of bus-only templates and of a `main` with only buses (`busmain`, `busonly` fixtures).
  - Now a path with no direct signals gets the largest template id beneath it. This relies on circom's post-order id numbering.
  - Then one rule remains: a path folds into its shallowest prefix with the same template id.
- **Unexpected I/O failures are typed.** These surface as `CompileError` or `CircomLensError` with an actionable message, never as raw Node errors with a stack:
  - circom output above 64 MiB
  - no usable temp directory
  - circom exiting 0 without writing outputs

## 2026-12-04: Default to O0; non-linear constraints are the headline metric

- **Analysis defaults to `--O0`** (it was `--O1`). At O1 circom substitutes subcomponent wires away. On `arrays.circom`, O1 left all 4 constraints in `main` and every subcomponent showed 0. O0 spread its 15 constraints across the components.
- **Rows rank by cumulative non-linear constraints,** then cumulative total, depth and path. `percent` is the share of non-linear constraints. O1 mostly removes *linear* constraints (`arrays`: 3 non-linear at both O0 and O1), so the non-linear count at O0 is close to what a production build pays. It is not identical: a product with a wire that O1 turns into a constant becomes linear.
- **The summary leads with non-linear:** `3 non-linear constraints (15 total) at O0; largest component: ...`. A table footer says that TOTAL at O0 includes linear constraints O1/O2 mostly remove.
- Rejected alternatives: keep O1 (the per-component view would mostly be empty), and compile twice (O0 attribution plus O1 totals) at double the compile time.
- A zero-constraint circuit that has subcomponents now says "no constraints" instead of "no subcomponents".

## 2026-12-04: `.circom` source scanner (`packages/core/src/source`)

Template names are not in `.r1cs` or `.sym`, so a small scanner reads them from the source.

- **It scans text; it does not parse circom.** A real parser would be a large dependency or a project of its own. Template grouping only needs three facts:
  - template names
  - the template of `component main`
  - for each template, which templates each component variable is assigned (`m = Mul();`, `arr[i] = Bits(8);`)
- Comments are blanked first; string literals are kept so `include "..."` still matches. Template bodies are found by brace matching.
- **An assignment counts only if its right-hand side is a known template name.** This drops function calls (`var k = f(2)`) without parsing expressions.
- **Includes resolve the way circom resolves them:** the including file's directory first, then each `-l` dir in order. Each real path is scanned once, so include cycles are harmless.
- **Problems are reported, not thrown.** An include that cannot be found or read becomes an `issues` entry, and scanning continues. Only an unreadable entry file throws (`SourceFileError`).
- **Blind spots.** In these cases the name is unknown, never wrong:
  - components assigned inside functions or through macros
  - templates defined in files reached in ways the scanner does not model

## 2026-12-04: Verifier gas estimate and the `cost` command

- **Formulas** (CLAUDE.md §7), BN254, with n = public inputs + public outputs (snarkjs counts both as public signals):
  - Groth16: `181k + 6k·n` to `207k + 7.16k·n`. The two published sources disagree, so the result is a range.
  - FFLONK: `200k + 0.9k·n`, a single value.
- **PLONK is rejected** with `UnsupportedEstimateError` until we have measured it. A guessed number would be worse than none. *(Superseded on 2026-12-06: PLONK is measured; see below.)*
- **Every estimate is `confidence: "unvalidated"`** until the snarkjs verifiers are deployed and measured in Foundry (week 3). The assumptions spell out that gas does not depend on constraint count. *(Superseded on 2026-12-06: the formulas are now measured; see below.)*
- **The tip about hashing public signals** appears only when n > 1. It states the n = 1 estimate and says that the hash costs extra constraints.
- **`cost <file.circom>`** compiles the circuit and reads the public signal count from the `.r1cs` header. It does not run the full analysis, because names and attribution are not needed.
- **The CLI is split into command modules** (`commands/*.ts`), each with its own usage text and option set. `run.ts` dispatches on the first argument and maps errors to exit codes.

## 2026-12-04: Diffing two analyses (`packages/core/src/diff`)

- **Instance rows match by path.** A moved or renamed component shows as `removed` plus `added`, and the totals stay exact.
- **Template rows match by name, not by id.** Template ids are not stable between compiles; name-mode groups merge parameter variants. An unnamed template (`template#<id>`) can therefore mismatch across versions.
- **Unchanged rows are left out.** A row is kept when it is added or removed, or when any of `self`, `cumulative`, non-linear or instance count differs.
- **Rows rank by |Δ non-linear|,** then |Δ total|, then depth, then key, the same priority as the breakdown. Percents are `null` when the before side is 0.
- **The summary's "biggest change" skips the root** (`main`, or main's template). The root always carries the whole change.
- **Both sides must use the same optimization level;** otherwise the deltas would mostly measure the optimizer.

## 2026-12-04: Comparing against a git ref (`packages/core/src/git`)

- **`git archive` into a temp dir, not `git worktree add` or `git checkout`.** Neither the user's working copy, nor the index, nor the worktree list changes, and a crash leaves at most a temp dir behind. The cost: files marked `export-ignore` in `.gitattributes` are missing from the materialized tree.
- **The ref is validated before git sees it.** An empty ref or one starting with `-` is rejected, which blocks option injection such as `--output=...`. The ref is then resolved to a commit with `rev-parse --verify --end-of-options <ref>^{commit}`, and only that SHA is passed on.
- **The whole repository is archived,** because circuits include files across directories. The tool targets circuit repositories, so this is an acceptable size.
- **Include dirs:**
  - A dir inside the repository is remapped into the materialized tree when it exists there, so a project's own `-l circuits/lib` uses the old version.
  - Other dirs stay unchanged. `node_modules/circomlib` is usually untracked, so the current install is used.
- **`materializeAtRef` only needs the file's directory to exist.** `compareCircuits` still compiles the working-copy file as the "after" side, so diffing a deleted file is not supported. Errors are `GitRefError`s with the cause: not a repository, unknown ref, or file absent at the ref.
- **Submodules are extracted too.** `git archive` leaves them out, and circom projects often vendor circomlib as one.
  - Each gitlink found with `git ls-tree` is archived from the submodule's own checkout at the recorded commit, recursively.
  - If the submodule is not checked out, or lacks that commit, a `GitRefError` names it and says to run `git submodule update --init`. It never silently falls back to the working copy.
  - Each tarball is deleted right after extraction, to keep peak disk use down.
- **Errors on the ref side name `<ref>:<path>`** (for example `HEAD:circuits/main.circom`), not the temp path, which is already deleted by the time the error is read.
- **Anonymous components are matched by template and source order, not by name.** circom names them `<Template>_<line>_<offset>`, so any edit above them would otherwise show phantom removed+added pairs. An instance-mode diff keys each one as `<Template>#anon<k>`, the k-th distinct anonymous `<Template>` among its siblings in source order, and keeps index suffixes. Rows still display the real path.

## 2026-12-06: MCP server package (`packages/mcp`)

- **A separate package, `circom-lens-mcp`, with its own bin.** It is the only package that depends on `@modelcontextprotocol/sdk` and `zod`, so `core` and the `circom-lens` CLI stay dependency-free. Installing them grew `node_modules` from 108 MB to 137 MB. Users run it with `npx -y circom-lens-mcp`.
- **File access is confined to a root:** `CIRCOM_LENS_ROOT`, or else the server's working directory.
  - An *implicit* root of `/` or the home directory is refused at startup: some clients (Claude Desktop) do not start servers in the project, and confining to `/` would silently confine nothing. An explicit `CIRCOM_LENS_ROOT` is always accepted. The server prints its root to stderr at startup.
  - Every path argument and include dir is resolved against the root and checked *after* `realpath`. This catches `..`, absolute paths and symlinks that leave the root.
  - Before circom runs, the source scanner lists every file the circuit includes, and each must be inside the root. A prompt-injected agent therefore cannot point circom at a file outside the root and read it back through compiler errors.
  - Limit: the check relies on the scanner resolving includes the way circom does (the file's directory, then `-l` dirs).
  - So the scanner mirrors circom where it matters: `include"x"` with no space matches, and paths are joined without textual normalization, so `link/../x` follows the symlink before `..`, as the filesystem and circom do.
  - circom looks up the main file's includes next to the path *as given*, not next to its symlink target, and the scanner does the same. A diff's materialized "before" file is compiled by its real path, so a committed symlink cannot make the check and the compile look in different places.
  - It **fails closed:** an include the scanner cannot resolve is an error before circom runs. Otherwise circom might resolve it differently and read a file outside the root, then echo it back in a parse error.
- **Error mapping:**
  - A `CircomLensError` becomes an `isError` result with its message and at most 10 circom diagnostics.
  - Anything else is a bug. Its stack goes to stderr, because stdout carries the MCP protocol, and the agent gets `internal error in circom-lens (please report): <message>`.
  - Schema violations are reported by the SDK (1.32) as `isError` results.
- **Results** have two text blocks: the one-line summary, then compact JSON. The same object is also sent as `structuredContent`.
- **circom gets a timeout** (`CIRCOM_LENS_TIMEOUT_MS`, default 120 s, at least 1 s). A runaway compile cannot hang an agent's session. It is killed with SIGKILL and reported as an `isError`.
- **`diff_circuits` with `git_ref` guards the "before" side like the working copy.**
  - `after_path` (and `before_path`, when given) goes through the root and include checks.
  - With `git_ref`, the old version is materialized from the repository that contains `after_path`, into a temp dir. Before circom runs on it, the same fail-closed include scan runs on the materialized circuit. Its files must be inside the tree's counterpart of the root (the whole tree when the root contains the repository) or inside the root itself (untracked include dirs such as `node_modules` stay in the working copy). History is no more trusted than the working copy: the agent picks the ref, and a fetched branch can be hostile. Committed symlinks that leave the tree are caught because the scanner checks real paths.
  - Refs starting with `-` are rejected before git runs, so a ref cannot become a git option.
  - Known limit: the whole repository is extracted, even when the root is a subdirectory of it.
- **`compareCircuits` takes `timeoutMs`**, so a diff respects `CIRCOM_LENS_TIMEOUT_MS` like the other tools. Each of the two compiles gets the full limit.

## 2026-12-06: HTML flamegraph export

- **It is an icicle chart.** `main` spans the full width on top, and each component depth is one row below. Children sit left to right, largest first. A top-down layout reads like the component path (`main.hasher.sbox[0]`).
- **Widths use non-linear constraints by default,** matching the breakdown's headline metric. A circuit with no non-linear constraints falls back to total constraints. The header names the metric used.
- **It has no JavaScript and no external URLs.** The page is inline CSS plus an inline SVG, and hovering a bar shows its counts through a native SVG `<title>`. It opens offline and is safe to attach to a PR or an issue. Names come from the circuit source and are HTML-escaped.
- **Its size is capped.** Bars narrower than 0.5 px are not drawn, nor are their descendants. At most `maxRects` bars (default 10 000) are drawn, breadth-first, so the cap drops the deepest detail first. The footer says how many components were left out.
- **Colors** are a stable hue per template name, so all instances of one template share a color. Components without a template are grey.

## 2026-12-06: Template breakdowns group by name

- **Rows are template names, not template instantiations.** circom gives every parameter instantiation its own template id (`Num2Bits(252)` and `Num2Bits(253)` differ). On Semaphore that produced two `Num2Bits` rows and a count of "91 templates". In a mixer example, `MiMCSponge ×21` hid a 22nd instance in a row below the top-N. Parameters are not in `.sym`, so the rows could not be told apart anyway.
- **`variants`** on each row says how many instantiations were merged. `templateId` is the smallest merged id. Unresolved ids stay separate rows (`template#<id>`), because their labels differ.
- Breakdown and diff now group the same way (diff already matched templates by name).
- The summary's "heaviest" skips main's template by name, since a merged row's id need not be main's.

## 2026-12-06: Measured verifier gas, bundled packages, CI

- **Gas is measured, not quoted from blog posts.** `bench/gas/measure.mjs` compiles a one-constraint circuit with n public signals (n = 1…32), runs snarkjs 0.7.6 setups for Groth16, PLONK and FFLONK, exports each Solidity verifier and calls it from a `forge test` contract. The metric is the gas of that external call to a verifier deployed in `setUp`: the call overhead and the cold account access (EIP-2929) are included, and the transaction base cost and outer calldata are not. (A first version deployed the verifier inside the test, which made the call warm and about 2.5k too cheap; the final review caught it.)
- **Local powers of tau** (power 14, fixed entropy). No download, and fine for gas. It must never be used for real proofs.
- **Five proofs per point.** The PLONK verifier inverts field elements with a Euclidean loop, so its gas varies with the proof by up to about 2.8k. Groth16 and FFLONK do not vary.
- **A size control** (n = 1 plus 1000 constraints) shows how much circuit size matters: nothing for Groth16, about +0.3k for FFLONK, within the noise for PLONK. The ranges cover it, and the copy still says gas does not depend on the constraint count, because the effect is that small.
- **Fit and tolerance:** a least-squares line over all samples, constants rounded to 10 gas; the ± is the largest miss (size control included), rounded up to 100 gas. The constants are copied by hand into `cost/index.ts`, and `cost.test.ts` fails if any committed measurement falls outside the returned range. CI does not need Foundry.
- **Outside 1–32 public signals the result says `confidence: "extrapolated"`**, in the summary too, because agents read the headline first.
- **Contract size:** `results.json` records each verifier's deployed bytecode. FFLONK verifiers exceed the EIP-170 limit at about 39 public signals (PLONK about 94, Groth16 about 247), so the estimate sets `fitsContractSizeLimit` and adds a tip instead of pricing an undeployable verifier silently.
- **PLONK is supported**, since it is now measured. `UnsupportedEstimateError` stays exported for future systems.
- **Core is bundled into `circom-lens` and `circom-lens-mcp`** with tsup and marked private. Only two packages are published, and no npm org is needed. `scripts/pack-smoke.sh` installs both tarballs into a clean project and runs them, which catches a bundle that only works inside the monorepo.
- **CI** runs typecheck, tests and the pack smoke on Node 22 and 24, with the official circom 2.2.3 binary pinned by sha256. `CIRCOM_LENS_REQUIRE_GOLDEN=1` turns a skipped golden test into a failure, so a broken CI setup cannot pass by testing nothing.

## 2026-12-07: GitHub Action

- **A JavaScript action with a committed bundle.** `action.yml` runs `packages/action/dist/index.js` on `node24`; tsup inlines core and everything else. A composite action calling `npx circom-lens` would depend on an npm release and on a network install per run. CI rebuilds and fails if the committed bundle differs.
- **No `@actions/*` packages.** Inputs (`INPUT_*`), outputs (`GITHUB_OUTPUT` heredocs), the job summary and workflow commands are a few lines each, and the comment uses `fetch` against the REST API. Workflow command messages are percent-encoded so circuit text cannot inject commands; report text is HTML-escaped.
- **One sticky comment per `comment-id`,** found by a hidden first-line marker (`<!-- circom-lens-action[:id] -->`) that a comment must start with. Other comments, including ones that quote the marker, are never edited.
- **Forks:** a 403/404 on writing the comment becomes a warning, not a failure; the job summary always has the report. The docs say to use `pull_request`, never `pull_request_target`, since the action compiles pull request code.
- **Base commit:** the pull request's base SHA (or `base-ref`). In a shallow checkout the action runs `git fetch --depth=1 origin <sha>` itself. A circuit missing at the base is reported as new, not as an error.
- **circom:** `CIRCOM_PATH`, else `circom` on `PATH`, else (Linux x64 only) the official 2.2.3 binary, checked against a pinned sha256 before it is made executable.
- **Failure:** a circuit that cannot be analyzed fails the step; growth fails it only when `fail-on-increase-percent` is set.


## 2026-12-11: Biome for lint and format

- **Biome instead of eslint + prettier.** typescript-eslint builds on the TypeScript JS API, and the repo is on TypeScript 7. Biome is one devDependency that does not depend on the `typescript` package, and it lints and formats. Pinned exactly (`2.6.10`); CI runs `npm run lint` (`biome ci .`).
- **Formatter settings follow the existing code** (2 spaces, double quotes, semicolons, trailing commas) with `lineWidth: 140`, so adopting it reformatted little.
- **The `recommended` preset, with one rule off: `style/noNonNullAssertion`.** The code uses `!` (110 places) where an index or map lookup is known to hit; removing them would mean adding runtime checks, a behavior change for no user benefit. The other findings were fixed: shadowing the global `escape`, untyped `let`, a comma operator, `forEach` callbacks that returned a value, string concatenation, and bracket access with literal keys. The ANSI regex keeps its control character with a `biome-ignore` comment.
- Generated and vendored files (`dist`, `node_modules`, `examples`, `bench/gas/out`, `docs`) are excluded in `biome.json`.

## 2026-12-14: Exact CLI integers and the cost input limit

- CLI integer options must be safe JavaScript integers; otherwise `Number()` can silently round an input before the command uses it. Existing minimums and digit-only syntax remain unchanged.
- Explicit `cost --public-inputs` counts use the MCP tool's existing 0–10000 range. This allows extrapolated/undeployable estimates with their existing warnings while keeping both input surfaces consistent. Circuit-derived counts and gas formulas are unchanged.
