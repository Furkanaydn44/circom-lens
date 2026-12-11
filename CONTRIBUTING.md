# Contributing

Thanks for helping. Issues and pull requests are welcome; small, focused changes are easiest to review. Issues labelled [good first issue](https://github.com/Furkanaydn44/circom-lens/labels/good%20first%20issue) are a good place to start. The issue forms ask for what we need to reproduce a bug, and security problems go through [SECURITY.md](SECURITY.md), not public issues.

## Setup

You need Node.js ≥ 22 and circom 2.2.3 (other ≥ 2.1 versions work, but the golden tests pin 2.2.3's counts).

```bash
npm install && npm run build
```

```bash
npm --prefix examples install --ignore-scripts
```

The second command installs the real circuits used by the golden tests (Semaphore, zk-kit, circomlib). Without it, or with another circom version, those tests are skipped, not failed.

## Tests

```bash
npm test && npm run typecheck && npm run lint
```

`npm run lint` is [Biome](https://biomejs.dev) (lint and format check); `npm run format` fixes formatting.

`npm test` builds first, because the MCP stdio test runs the built server. Tests that need circom or git skip when they are missing.

## Gas benchmark

The gas formulas come from measurements of snarkjs verifiers in Foundry. If you change snarkjs versions or want to re-check them, see [bench/gas/README.md](bench/gas/README.md). You don't need Foundry for the normal test suite.

## Layout

- `packages/core`: all the logic (r1cs/sym parsers, attribution, breakdown, diff, gas estimate, flamegraph). No CLI or MCP dependencies.
- `packages/cli`: the `circom-lens` command, a thin layer over core.
- `packages/mcp`: the `circom-lens-mcp` server, a thin layer over core. It confines file access to a root directory; keep that in mind when touching paths or includes.
- `examples/`: real circuits and their golden numbers.
- `docs/decisions.md`: why things are the way they are. Read the relevant entry before changing behaviour, and add one when you make a decision.

## Conventions

- TypeScript strict, ESM, no `any`, no silent `catch`.
- Errors in core are typed (`CircomLensError` subclasses); the CLI and MCP map them to exit codes and `isError` results.
- Output stays bounded: top-N with truncation flags, never whole constraint lists.
- Never claim that verifier gas depends on the constraint count.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- Write a failing test first for every behaviour change or bug fix.
- The GitHub Action runs its committed bundle, `packages/action/dist/index.js`. After changing `packages/action` or `packages/core`, run `npm run build` and commit the bundle; CI fails when it is stale.
