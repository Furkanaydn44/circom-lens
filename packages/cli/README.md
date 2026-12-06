# circom-lens

See where a Circom circuit's constraints come from: a ranked breakdown per component or per template, a diff between two versions, an HTML flamegraph, and a verifier gas estimate fitted to measured snarkjs verifiers.

You need Node.js ≥ 22 and [circom](https://docs.circom.io/getting-started/installation/) ≥ 2.1 on your `PATH` (or set `CIRCOM_PATH`).

```bash
npx circom-lens breakdown circuits/main.circom -l node_modules --by template --sort self
```

```bash
npx circom-lens diff circuits/main.circom --ref HEAD -l node_modules
```

```bash
npx circom-lens cost --system groth16 --public-inputs 3
```

Attribution of constraints to components is a heuristic, most faithful at `--O0` (the default). Verifier gas depends on the proof system and the number of public signals, not on the constraint count.

The MCP server for AI agents is [`circom-lens-mcp`](https://www.npmjs.com/package/circom-lens-mcp).

Docs, examples and source: https://github.com/Furkanaydn44/circom-lens

MIT licensed.
