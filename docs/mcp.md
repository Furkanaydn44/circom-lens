# circom-lens MCP server

`circom-lens-mcp` gives an AI agent (Claude Code, Cursor, Claude Desktop, any MCP client) deterministic constraint-cost data for Circom circuits. It speaks MCP over stdio. It never calls an LLM: the tools return compact JSON, and the agent does the reasoning.

You need Node.js ≥ 22 and [`circom`](https://docs.circom.io/getting-started/installation/) ≥ 2.1 on `PATH` (or set `CIRCOM_PATH`).

## Install

`circom-lens-mcp` is not on npm yet. Build it from source (`npm install && npm run build` in a clone of this repository); the server is then `packages/mcp/dist/main.js`. In the snippets below, replace `/path/to/circom-lens` with your clone. After the first release, `npx -y circom-lens-mcp` will replace `node /path/to/circom-lens/packages/mcp/dist/main.js`.

**Claude Code** — run this in your circuit project:

```bash
claude mcp add circom-lens -e CIRCOM_LENS_ROOT="$PWD" -- node /path/to/circom-lens/packages/mcp/dist/main.js
```

**Cursor** — `.cursor/mcp.json` in your project:

```json
{
  "mcpServers": {
    "circom-lens": {
      "command": "node",
      "args": ["/path/to/circom-lens/packages/mcp/dist/main.js"],
      "env": { "CIRCOM_LENS_ROOT": "${workspaceFolder}" }
    }
  }
}
```

**Claude Desktop** — `claude_desktop_config.json`. Claude Desktop does not start servers in your project, so set the root explicitly:

```json
{
  "mcpServers": {
    "circom-lens": {
      "command": "node",
      "args": ["/path/to/circom-lens/packages/mcp/dist/main.js"],
      "env": { "CIRCOM_LENS_ROOT": "/absolute/path/to/your/circuits" }
    }
  }
}
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `CIRCOM_LENS_ROOT` | the server's working directory, unless that is `/` or your home directory (then the server refuses to start) | Every path a tool receives is resolved against this directory and must stay inside it, after symlinks are resolved. Every file a circuit includes must resolve inside it too, so `node_modules/circomlib` should live under the root. An include that cannot be resolved is rejected before circom runs. |
| `CIRCOM_LENS_TIMEOUT_MS` | `120000` | circom is stopped after this many milliseconds (minimum `1000`). |
| `CIRCOM_PATH` | `circom` on `PATH` | The circom binary to run. |

At startup the server prints `circom-lens-mcp: root <path>` to stderr. If a variable is invalid, it prints `circom-lens-mcp: <reason>` instead and exits with code 1.

## Tools

Paths are relative to the root. Results carry a one-line summary and the same data as JSON, and every list is bounded (`top_n`, with `truncated` and `omittedRows`).

| Tool | Input | Returns |
|---|---|---|
| `compile_circuit` | `path`, `optimization?` (`O0` default, `O1`, `O2`), `include_dirs?` | Totals: constraints, linear, non-linear, wires, public/private signals. On a compile error it returns `success: false` with circom's errors at `file:line`. |
| `constraint_breakdown` | the same, plus `top_n?` (15), `max_depth?` (3, instance rows only), `group_by?` (`instance` \| `template`), `sort_by?` (`cumulative` \| `self`, template rows only) | Components or templates ranked by non-linear constraints, with self and cumulative counts and percentages. Template rows merge parameter variants (`variants`); `sort_by: "self"` ranks templates by the constraints they generate themselves, so wrappers such as `Poseidon` do not crowd out the template doing the work. |
| `diff_circuits` | `after_path`, plus exactly one of `before_path` or `git_ref`; the same options | Total deltas, plus the components or templates that were added, removed or changed, ranked by non-linear delta. With `git_ref`, `after_path` is compared with its committed version at that ref. |
| `estimate_costs` | `proof_system` (`groth16` \| `plonk` \| `fflonk`), `public_inputs`, `curve?` (`bn254` only) | A verifier gas range fitted to measured snarkjs verifiers, with its formula and assumptions ([gas.md](gas.md)). |

## Prompts

| Prompt | Arguments | Workflow |
|---|---|---|
| `optimize-circuit` | `path` | breakdown (instance, and template ranked by self) → explain the largest contributors → change the circuit → `diff_circuits` against `HEAD` → report before/after |
| `review-circuit-cost` | `path`, `proof_system?` | compile → template breakdown → gas estimate for the circuit's public signals → summary |

## What it does not do

- **Attribution is heuristic.** An `.r1cs` file has no source locations, so constraints are assigned to components from the wires they touch (see [attribution.md](attribution.md)). It is most faithful at `O0`, the default. At `O1`/`O2` circom merges and removes constraints, which blurs it. Every result says `"attribution": "heuristic"` and names its optimization level.
- **Gas is a fitted measurement, not a quote.** It is the gas of a contract calling an already deployed snarkjs 0.7.6 verifier, measured at 1–32 public signals; the transaction's 21k base cost and calldata come on top (see [gas.md](gas.md)). Verifier gas depends on the proof system and the number of public signals, **not** on the constraint count.
- **No proving, setup or verification.** It does not wrap snarkjs. Other MCP servers do that.
- **No soundness checks.** A lower constraint count can mean a missing constraint. Review optimizations for soundness yourself.
