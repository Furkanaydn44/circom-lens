# GitHub Action

The circom-lens action compiles each circuit you list in two versions: the pull request's head and its base commit. It compares them template by template and posts one comment on the pull request. Each new push edits that comment instead of adding a new one. The same report goes to the job summary.

```yaml
name: Circuits

on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  constraints:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: npm ci   # if your circuits include node_modules/circomlib
      - uses: Furkanaydn44/circom-lens@v0
        with:
          circuits: |
            circuits/main.circom
          include-dirs: |
            node_modules
```

`@v0` follows the latest compatible release. To pin an exact version, use a commit SHA.

You don't need a circom install step. If `circom` is not on `PATH` (or `CIRCOM_PATH`), the action downloads the official circom 2.2.3 Linux x64 binary and checks it against a pinned sha256. On other runners, install circom in an earlier step.

A shallow checkout (the `actions/checkout` default) is fine: the action fetches the base commit itself. If that fails, use `fetch-depth: 0`.

## Example report

This is the action's report for a change that swaps the MiMC hasher for Poseidon in [`examples/mixer`](../examples/mixer), from a local run of the action:

> **circom-lens: constraint changes**
>
> <details><summary><code>circuits/withdraw.circom</code>: non-linear 28421 → 5360 (−23061, −81.1%); total 38247 → 16878 (−21369, −55.9%)</summary>
>
> | template | NL before | NL after | Δ NL | Δ total | status |
> |---|--:|--:|--:|--:|---|
> | MiMCSponge | 28380 | - | −28380 | −38013 | removed |
> | MiMCFeistel | 28380 | - | −28380 | −37862 | removed |
> | Withdraw | 28421 | 5360 | −23061 | −21369 |  |
> | HashPair | 27720 | 5103 | −22617 | −21063 |  |
> | MerkleProof | 26440 | 4900 | −21540 | −20060 |  |
> | Poseidon | - | 5319 | +5319 | +16644 | added |
> | PoseidonEx | - | 5319 | +5319 | +16579 | added |
> | Sigma | - | 5319 | +5319 | +5319 | added |
> | HashOne | 660 | 216 | −444 | −306 |  |
> | MixS | - | 0 | 0 | +3703 | added |
>
> 3 more changed rows not shown.
>
> </details>
>
> <sub>Compared 455f2fe → 51f519d at O0. Non-linear constraints drive proving cost. Attribution of constraints to templates is heuristic. Made with [circom-lens](https://github.com/Furkanaydn44/circom-lens).</sub>

## Inputs

| input | default | meaning |
|---|---|---|
| `circuits` | required | `.circom` files to compare, one per line, relative to the repository root. At most 20. Lines starting with `#` are ignored. |
| `include-dirs` | | Include directories for circom, one per line (like `circom -l`). |
| `optimization` | `O0` | circom optimization level for both sides: `O0`, `O1` or `O2`. `O0` attributes constraints most faithfully. |
| `group-by` | `template` | Rows per `template` or per component `instance`. |
| `top` | `10` | Changed rows shown per circuit (1–50). |
| `base-ref` | the pull request's base | Commit to compare against, as a SHA or `origin/<branch>`; needed outside `pull_request` events. A branch name is fetched if missing. |
| `comment` | `true` | Post or update the pull request comment. The job summary is always written. |
| `comment-id` | | Set when several circom-lens steps run on one pull request, so each keeps its own comment. |
| `fail-on-increase-percent` | | Fail the step when any circuit's non-linear constraints grow by more than this percent. Growth from zero to a positive count exceeds any configured threshold. |
| `github-token` | `${{ github.token }}` | Token for the comment; it needs `pull-requests: write`. |

## Outputs

| output | meaning |
|---|---|
| `report` | The Markdown report. |
| `max-non-linear-percent` | The largest change in non-linear constraints across the compared circuits, in percent; empty if no compared circuit has a defined percentage (for example, every base count is zero). |

## What the report shows

- One line per circuit: non-linear and total constraints before → after, with the change.
- For each changed circuit, a collapsible table of the templates (or components) that changed, ranked by their change in non-linear constraints.
- A circuit added in the pull request shows as a new circuit. A circuit that fails to compile, or cannot be found, shows its error and fails the step; the other circuits are still compared.
- Circuits inside git submodules are not supported: the base commit is not in the submodule's repository, so they show an error.

The action updates only a comment it wrote itself: one that starts with its marker and whose author is the token's own account (a bot for `GITHUB_TOKEN`). If the comment cannot be posted for another reason, such as an API outage, the step warns and the report stays in the job summary.

Non-linear constraints are the headline because they drive proving time and memory. Attribution of constraints to templates is a heuristic; see [attribution.md](attribution.md). The report says nothing about gas: verifier gas depends on the proof system and the number of public signals, not on the constraint count.

## Pull requests from forks

Use the `pull_request` event. **Do not use `pull_request_target`:** the action compiles the code in the pull request, and `pull_request_target` would run it with a token that can write to your repository.

On `pull_request` from a fork, GitHub gives the workflow a read-only token. So the action cannot comment, and it says so in a warning. It does not fail the step, and the report is still in the job summary.
