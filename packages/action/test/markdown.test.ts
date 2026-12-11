import type { CircuitTotals, DiffResult, DiffRow } from "@circom-lens/core";
import { describe, expect, test } from "vitest";

import { type CircuitReport, marker, renderReport } from "../src/markdown.js";

const totals = (nonLinear: number, constraints: number): CircuitTotals => ({
  constraints,
  linear: constraints - nonLinear,
  nonLinear,
  wires: 0,
  publicOutputs: 0,
  publicInputs: 0,
  privateInputs: 0,
  labels: 0,
});

function diff(rows: DiffRow[], before: [number, number], after: [number, number], extra: Partial<DiffResult> = {}): DiffResult {
  const dNl = after[0] - before[0];
  const dC = after[1] - before[1];
  return {
    summary: "",
    attribution: "heuristic",
    optimization: "O0",
    groupBy: "template",
    before: { source: "a@base", totals: totals(...before) },
    after: { source: "a", totals: totals(...after) },
    totalDelta: {
      constraints: dC,
      nonLinear: dNl,
      constraintsPercent: before[1] === 0 ? null : Math.round((dC / before[1]) * 1000) / 10,
      nonLinearPercent: before[0] === 0 ? null : Math.round((dNl / before[0]) * 1000) / 10,
    },
    rows,
    truncated: false,
    omittedRows: 0,
    templateNameIssues: [],
    ...extra,
  };
}

const side = (nonLinear: number, cumulative: number) => ({ instances: 1, self: cumulative, cumulative, nonLinear });
const OPTS = { commentId: "", baseSha: "1234567890abcdef", headSha: "fedcba0987654321", optimization: "O0" as const };

const MIXER: CircuitReport = {
  path: "mixer/withdraw.circom",
  kind: "diff",
  diff: diff(
    [
      { key: "MiMCSponge", depth: null, status: "removed", before: side(28380, 38013), after: null, deltaNonLinear: -28380, delta: -38013 },
      { key: "Poseidon", depth: null, status: "added", before: null, after: side(5319, 16644), deltaNonLinear: 5319, delta: 16644 },
      {
        key: "HashPair",
        depth: null,
        status: "changed",
        before: side(27720, 30000),
        after: side(5103, 8937),
        deltaNonLinear: -22617,
        delta: -21063,
      },
    ],
    [28421, 38247],
    [5360, 16878],
    { truncated: true, omittedRows: 4 },
  ),
};

describe("renderReport", () => {
  test("a changed circuit, an unchanged one, a new one and an error", () => {
    const reports: CircuitReport[] = [
      MIXER,
      { path: "same.circom", kind: "diff", diff: diff([], [244, 769], [244, 769]) },
      { path: "new.circom", kind: "new", totals: totals(244, 769) },
      { path: "broken.circom", kind: "error", message: "compile failed: main.circom:3: syntax error" },
    ];
    expect(renderReport(reports, OPTS)).toBe(`<!-- circom-lens-action -->
### circom-lens: constraint changes

<details><summary><code>mixer/withdraw.circom</code>: non-linear 28421 → 5360 (−23061, −81.1%); total 38247 → 16878 (−21369, −55.9%)</summary>

| template | NL before | NL after | Δ NL | Δ total | status |
|---|--:|--:|--:|--:|---|
| MiMCSponge | 28380 | - | −28380 | −38013 | removed |
| Poseidon | - | 5319 | +5319 | +16644 | added |
| HashPair | 27720 | 5103 | −22617 | −21063 |  |

4 more changed rows not shown.

</details>

- <code>same.circom</code>: no change (244 non-linear, 769 total)
- <code>new.circom</code>: new circuit (244 non-linear, 769 total)
- ⚠️ <code>broken.circom</code>: could not analyze: compile failed: main.circom:3: syntax error

<sub>Compared 1234567 → fedcba0 at O0. Non-linear constraints drive proving cost. Attribution of constraints to templates is heuristic. Made with [circom-lens](https://github.com/Furkanaydn44/circom-lens).</sub>
`);
  });

  test("text from the circuit is escaped in tables, summaries and lines", () => {
    const evil = "a|b<c>`d`\nx";
    const reports: CircuitReport[] = [
      {
        path: "p<i>.circom",
        kind: "diff",
        diff: diff(
          [{ key: evil, depth: null, status: "added", before: null, after: side(1, 1), deltaNonLinear: 1, delta: 1 }],
          [0, 0],
          [1, 1],
        ),
      },
      { path: "e.circom", kind: "error", message: "bad <script>\n| x" },
    ];
    const md = renderReport(reports, OPTS);
    expect(md).toContain("| a\\|b&lt;c&gt;&#96;d&#96; x | - | 1 | +1 | +1 | added |");
    expect(md).toContain("<code>p&lt;i&gt;.circom</code>: non-linear 0 → 1 (+1); total 0 → 1 (+1)");
    expect(md).toContain("could not analyze: bad &lt;script&gt; \\| x");
    expect(md).not.toContain("<script>");
  });

  test("a long report is cut at a circuit boundary with a note", () => {
    const reports = Array.from({ length: 20 }, (_, i): CircuitReport => ({ ...MIXER, path: `c${i}.circom` }));
    const md = renderReport(reports, { ...OPTS, maxLength: 3000 });
    expect(md.length).toBeLessThanOrEqual(3000);
    const shown = md.match(/<details>/g)?.length ?? 0;
    expect(shown).toBeGreaterThan(0);
    expect(md).toContain(`_Report truncated (${20 - shown} circuits not shown; see the job summary)._`);
    expect(md.startsWith(marker(""))).toBe(true);
  });

  test("the marker carries the comment id", () => {
    expect(marker("")).toBe("<!-- circom-lens-action -->");
    expect(marker("main")).toBe("<!-- circom-lens-action:main -->");
    expect(renderReport([MIXER], { ...OPTS, commentId: "main" }).startsWith("<!-- circom-lens-action:main -->\n")).toBe(true);
  });

  test("instance rows say component", () => {
    const md = renderReport([{ ...MIXER, diff: { ...MIXER.diff, groupBy: "instance" } }], OPTS);
    expect(md).toContain("| component | NL before |");
  });
});
