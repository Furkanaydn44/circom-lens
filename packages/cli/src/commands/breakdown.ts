import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  type Analysis,
  analyzeCircuit,
  CircomLensError,
  constraintBreakdown,
  renderFlamegraph,
  templateBreakdown,
} from "@circom-lens/core";

import {
  type Command,
  integerOption,
  OPTIMIZATION_HELP,
  OPTIMIZATION_OPTIONS,
  optimizationOf,
  parse,
  printJson,
  UsageError,
} from "../args.js";
import { formatBreakdownTable, formatTemplateTable } from "../format.js";

const USAGE = `Usage:
  circom-lens breakdown <file.circom> [options]

Options:
${OPTIMIZATION_HELP}
  --top N              show at most N components (default 15)
  --depth N            show components down to depth N, main = 0 (default 3)
  --by instance|template
                       group by component instance (default) or by template
  --sort cumulative|self
                       with --by template: rank by cumulative constraints
                       (default) or by the template's own constraints
  -l, --include DIR    add an include path for circom (repeatable)
  --json               print the result as JSON
  --html FILE          also write a self-contained HTML flamegraph
  -h, --help           show this help
`;

export const breakdown: Command = {
  usage: USAGE,
  async run(argv, io) {
    const { values, positionals } = parse(argv, {
      ...OPTIMIZATION_OPTIONS,
      top: { type: "string" },
      depth: { type: "string" },
      by: { type: "string" },
      sort: { type: "string" },
      include: { type: "string", short: "l", multiple: true },
      json: { type: "boolean" },
      html: { type: "string" },
      help: { type: "boolean", short: "h" },
    });
    if (values.help) {
      io.stdout(USAGE);
      return 0;
    }
    const [source, ...extra] = positionals;
    if (source === undefined) throw new UsageError("missing <file.circom>");
    if (extra.length > 0) throw new UsageError(`unexpected argument "${extra[0]}"`);
    const optimization = optimizationOf(values);
    const by = values.by ?? "instance";
    if (by !== "instance" && by !== "template") throw new UsageError(`--by must be "instance" or "template", got "${by}"`);
    const sort = values.sort ?? "cumulative";
    if (sort !== "cumulative" && sort !== "self") {
      throw new UsageError(`--sort must be "cumulative" or "self", got "${sort}"`);
    }
    if (values.sort !== undefined && by !== "template") throw new UsageError("--sort needs --by template");
    const topN = integerOption("top", values.top, 1);
    const maxDepth = integerOption("depth", values.depth, 0);

    const analysis = await analyzeCircuit({ source, optimization, includeDirs: values.include ?? [], env: io.env });
    // Written before the table so a bad path fails fast; it always draws the instance tree.
    if (values.html !== undefined) await writeFlamegraph(analysis, values.html, io.stderr);
    const opts: { topN?: number; maxDepth?: number } = {};
    if (topN !== undefined) opts.topN = topN;
    if (by === "template") {
      // --depth does not apply to template groups.
      const result = templateBreakdown(analysis, { ...opts, sort });
      if (values.json) printJson(io, result);
      else io.stdout(formatTemplateTable(result));
      return 0;
    }
    if (maxDepth !== undefined) opts.maxDepth = maxDepth;
    const result = constraintBreakdown(analysis, opts);
    if (values.json) printJson(io, result);
    else io.stdout(formatBreakdownTable(result));
    return 0;
  },
};

async function writeFlamegraph(analysis: Analysis, file: string, stderr: (text: string) => void): Promise<void> {
  const abs = resolve(file);
  try {
    await writeFile(abs, renderFlamegraph(analysis));
  } catch (err) {
    throw new CircomLensError(`cannot write ${abs}: ${(err as Error).message}`);
  }
  // stderr, so --json output on stdout stays parseable.
  stderr(`wrote flamegraph: ${abs}\n`);
}
