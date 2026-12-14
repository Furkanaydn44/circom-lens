# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- The Action fails a configured growth threshold when non-linear constraints increase from zero, while leaving undefined percentages empty in the output.

## [0.1.1] - 2026-12-11

### Added

- MCP Registry metadata: `circom-lens-mcp` declares `mcpName` `io.github.Furkanaydn44/circom-lens`, and `server.json` describes it for the [MCP Registry](https://registry.modelcontextprotocol.io).

### Changed

- The `bin` paths no longer start with `./` (npm rewrote them at publish time and warned).
- The package READMEs and docs install with `npx`.

## [0.1.0] - 2026-12-11

### Added

- `.r1cs` and `.sym` readers, and attribution of every constraint to the component that created it.
- `circom-lens breakdown`: constraints per component instance or per template, ranked by non-linear constraints. Template rows merge parameter variants; `--sort self` ranks templates by the constraints they generate themselves.
- `circom-lens diff`: compare two circuits, or a circuit with its version at a git ref (`--ref`, submodules included).
- `circom-lens cost`: a verifier gas range for Groth16 and FFLONK from the number of public signals.
- `breakdown --html`: a self-contained HTML flamegraph.
- GitHub Action, used as `@v0` (`uses: Furkanaydn44/circom-lens`): diffs circuits against the pull request's base and keeps one sticky comment with the per-template changes; optional failure threshold on non-linear growth.
- `circom-lens-mcp`: an MCP server (stdio) with `compile_circuit`, `constraint_breakdown`, `diff_circuits` and `estimate_costs`, the `optimize-circuit` and `review-circuit-cost` prompts, file access confined to a root directory, and a circom timeout.
- Examples and golden tests on Semaphore, zk-kit and a Tornado-style mixer.
- PLONK verifier gas estimates.
- Gas estimates report `fitsContractSizeLimit` and warn when a snarkjs verifier would exceed the EIP-170 contract size limit; counts outside the measured 1–32 public signals are labelled `extrapolated`.
- `bench/gas`: measures snarkjs verifier gas in Foundry; results in `bench/gas/results.json`.

### Changed

- Verifier gas formulas are now fitted to measured snarkjs 0.7.6 verifiers (`confidence: "measured"`) instead of published benchmarks.
