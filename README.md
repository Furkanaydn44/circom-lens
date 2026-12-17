# circom-lens

[![npm](https://img.shields.io/npm/v/circom-lens.svg)](https://www.npmjs.com/package/circom-lens) [![CI](https://github.com/Furkanaydn44/circom-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/Furkanaydn44/circom-lens/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**See where a Circom circuit's constraints come from, per component and per template, for AI agents ([MCP](https://modelcontextprotocol.io)) and for you (CLI).**

`circom-lens` compiles your circuit, attributes every R1CS constraint to the component that created it, and gives you a ranked breakdown, a diff between two versions, and an HTML flamegraph. Its MCP server gives Claude Code, Cursor or any MCP client the same deterministic numbers, so an agent can optimize a circuit and check its own work.

**Status:** early (0.x). It works on real circuits (Semaphore, zk-kit; see below); expect the output format to change before 1.0.

![Terminal demo: circom-lens breakdown shows MiMC at 99.9% of a withdrawal circuit's non-linear constraints; after swapping MiMC for Poseidon, circom-lens diff shows 28421 → 5360 non-linear constraints (−81.1%).](docs/demo.gif)

*A Tornado-style withdrawal circuit, swapping MiMC for Poseidon: −81.1% non-linear constraints. The commands and full output are in [examples/](examples/README.md).*

Try it in your circuit project (needs Node.js ≥ 22 and circom; see [Quick start](#quick-start)):

```bash
npx circom-lens breakdown circuits/main.circom -l node_modules --by template
```

## Why

`circom` and `snarkjs r1cs info` tell you *how many* constraints a circuit has. circom-lens tells you *where* they come from: which component, which template, and what changed between two versions. Linters such as circomspect look for bugs; circom-lens looks at cost. It runs no LLM itself: the numbers are deterministic, and the agent (or you) does the reasoning.

## What it does

- **Breakdown:** constraints per component instance (`main.hasher.sbox[3]`) or per template (`Poseidon ×22`), with self and cumulative counts. Non-linear constraints are the headline number, because they drive proving cost.
- **Diff:** compare two circuits, or a circuit with its version at a git ref, and see which components or templates changed.
- **Flamegraph:** a self-contained HTML file (no scripts, no external requests) of the whole component tree.
- **Verifier gas estimate:** for Groth16, PLONK or FFLONK, from the proof system and the number of public signals, fitted to measured snarkjs verifiers ([how](docs/gas.md)).

Every result is plain JSON plus a one-line summary, and every list is bounded, so it fits in an agent's context.

## What it does not do

- **Attribution is a heuristic.** An `.r1cs` file has no source locations, so each constraint is assigned to a component from the signals it touches ([how](docs/attribution.md)). It is most faithful at `--O0`, the default; `--O1`/`--O2` merge and remove constraints, which blurs it. Every result says `"attribution": "heuristic"` and names its optimization level.
- **Gas is a fitted measurement, not a quote.** It is the gas of a contract calling an already deployed snarkjs 0.7.6 verifier, measured at 1–32 public signals; the transaction's 21k base cost and calldata come on top ([details](docs/gas.md)). Verifier gas depends on the proof system and the number of public signals, **not** on the constraint count. Constraints drive proving time and memory instead.
- **No proving, trusted setup or verification.** Use snarkjs for that.
- **No soundness checks.** A lower constraint count can mean a missing constraint. Review every optimization for soundness.
- **No Noir.** Use the official `noir-profiler`.

## Quick start

You need Node.js ≥ 22 and [circom](https://docs.circom.io/getting-started/installation/) ≥ 2.1 on your `PATH` (or set `CIRCOM_PATH`).

In your circuit project:

```bash
npx circom-lens breakdown circuits/main.circom -l node_modules
```

```bash
npx circom-lens breakdown circuits/main.circom -l node_modules --by template --sort self
```

```bash
npx circom-lens diff circuits/main.circom --ref HEAD -l node_modules
```

```bash
npx circom-lens breakdown circuits/main.circom -l node_modules --html flame.html
```

```bash
npx circom-lens cost --system groth16 --public-inputs 3
```

`-l` adds an include directory, as with `circom -l`; repeat it for each one. Add `--json` for machine-readable output.

### With an AI agent (MCP)

For Claude Code, run this in your circuit project:

```bash
claude mcp add circom-lens -e CIRCOM_LENS_ROOT="$PWD" -- npx -y circom-lens-mcp
```

The server exposes `compile_circuit`, `constraint_breakdown`, `diff_circuits` and `estimate_costs`, plus an `optimize-circuit` prompt (breakdown → change → diff → verify). Setup for Cursor and Claude Desktop, configuration and the full tool reference are in [docs/mcp.md](docs/mcp.md).

The server only reads files inside its root directory (`CIRCOM_LENS_ROOT`, here your project), including every file a circuit includes, so keep `node_modules/circomlib` inside the project.

The server is listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.Furkanaydn44/circom-lens` and on [Glama](https://glama.ai/mcp/servers/Furkanaydn44/circom-lens), where you can browse its tools and see its quality score:

[![circom-lens MCP server](https://glama.ai/mcp/servers/Furkanaydn44/circom-lens/badges/score.svg)](https://glama.ai/mcp/servers/Furkanaydn44/circom-lens)

### In CI (GitHub Action)

The action compares each circuit with its version at the pull request's base and keeps one comment on the pull request up to date with what changed:

```yaml
- uses: Furkanaydn44/circom-lens@v0
  with:
    circuits: circuits/main.circom
    include-dirs: node_modules
```

Permissions, inputs, fork pull requests and a failure threshold: [docs/github-action.md](docs/github-action.md).

## On real circuits

[Semaphore](https://github.com/semaphore-protocol/semaphore) v4, Merkle depth 20: 9670 non-linear constraints. Ranked by the constraints each template generates itself:

```
$ circom-lens breakdown semaphore/main.circom -l … --by template --sort self --top 6
TEMPLATE          INSTANCES  VARIANTS  SELF-NL     %  SELF  EXAMPLE
Sigma                  1782         1     5346  55.3  5346  main.BinaryMerkleRoot_61_2983.Poseidon_46_1692[0].pEx.sigmaF[0][0]
MontgomeryAdd           680         1     2040  21.1  2040  main.BabyPbk_52_2501.mulFix.segments[0].adders[0]
MultiMux3                85         1     1275  13.2  1615  main.BabyPbk_52_2501.mulFix.segments[0].windows[0].mux
Num2Bits                  3         3      525   5.4   528  main.BabyPbk_52_2501.pvkBits
MontgomeryDouble         87         1      348   3.6   348  main.BabyPbk_52_2501.mulFix.segments[0].dblLast
IsZero                   21         1       42   0.4    42  main.BinaryMerkleRoot_61_2983.IsEqual_37_1440[0].isz
…
```

More than half of Semaphore is the S-box (`Sigma`) of its 22 Poseidon hashes; most of the rest is the Baby Jubjub key derivation. [examples/](examples/README.md) has the exact commands, zk-kit circuits, and the mixer diff above. Golden tests pin their totals and the key rows.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Design decisions and their reasons are in [docs/decisions.md](docs/decisions.md).

## License

[MIT](LICENSE)
