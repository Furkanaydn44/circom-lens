import { analyzeCircuit, constraintBreakdown, templateBreakdown } from "@circom-lens/core";

import {
  OPTIMIZATION_HELP,
  OPTIMIZATION_OPTIONS,
  UsageError,
  integerOption,
  optimizationOf,
  parse,
  printJson,
  type Command,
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
  -l, --include DIR    add an include path for circom (repeatable)
  --json               print the result as JSON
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
      include: { type: "string", short: "l", multiple: true },
      json: { type: "boolean" },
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
    const topN = integerOption("top", values.top, 1);
    const maxDepth = integerOption("depth", values.depth, 0);

    const analysis = await analyzeCircuit({ source, optimization, includeDirs: values.include ?? [], env: io.env });
    const opts: { topN?: number; maxDepth?: number } = {};
    if (topN !== undefined) opts.topN = topN;
    if (by === "template") {
      // --depth does not apply to template groups.
      const result = templateBreakdown(analysis, opts);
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
