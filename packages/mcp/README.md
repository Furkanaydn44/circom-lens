# circom-lens-mcp

An MCP server (stdio) that gives AI agents such as Claude Code, Cursor and Claude Desktop deterministic constraint-cost data for Circom circuits: compile results, per-component and per-template breakdowns, diffs between versions or git refs, and verifier gas estimates fitted to measured snarkjs verifiers. It calls no LLM itself.

You need Node.js ≥ 22 and [circom](https://docs.circom.io/getting-started/installation/) ≥ 2.1 on your `PATH` (or set `CIRCOM_PATH`).

For Claude Code, run this in your circuit project:

```bash
claude mcp add circom-lens -e CIRCOM_LENS_ROOT="$PWD" -- npx -y circom-lens-mcp
```

The server only reads files inside `CIRCOM_LENS_ROOT`, including every file a circuit includes.

Tools: `compile_circuit`, `constraint_breakdown`, `diff_circuits`, `estimate_costs`. Prompts: `optimize-circuit`, `review-circuit-cost`.

Setup for Cursor and Claude Desktop, configuration and the tool reference: https://github.com/Furkanaydn44/circom-lens/blob/main/docs/mcp.md

MIT licensed.
