import { compareCircuits, type CompareOptions } from "@circom-lens/core";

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
import { formatDiffTable } from "../format.js";

const USAGE = `Usage:
  circom-lens diff <before.circom> <after.circom> [options]
  circom-lens diff <file.circom> --ref <git-ref> [options]

Compiles both versions at the same optimization level and shows where the
constraint counts changed. With --ref, the "before" side is <file.circom> as
committed at <git-ref>; the working copy is not touched.

Options:
  --ref REF            compare against this git ref (branch, tag, commit)
${OPTIMIZATION_HELP}
  --top N              show at most N changed rows (default 15)
  --depth N            show components down to depth N, main = 0 (default 3)
  --by instance|template
                       match by component instance (default) or by template name
  -l, --include DIR    add an include path for circom (repeatable)
  --json               print the result as JSON
  -h, --help           show this help
`;

export const diff: Command = {
  usage: USAGE,
  async run(argv, io) {
    const { values, positionals } = parse(argv, {
      ...OPTIMIZATION_OPTIONS,
      ref: { type: "string" },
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
    const ref = values.ref;
    const expected = ref === undefined ? 2 : 1;
    if (positionals.length !== expected) {
      throw new UsageError(
        ref === undefined
          ? "expected <before.circom> <after.circom>, or <file.circom> --ref <git-ref>"
          : "with --ref, pass exactly one <file.circom>",
      );
    }
    const by = values.by ?? "instance";
    if (by !== "instance" && by !== "template") throw new UsageError(`--by must be "instance" or "template", got "${by}"`);
    const optimization = optimizationOf(values);
    const topN = integerOption("top", values.top, 1);
    const maxDepth = integerOption("depth", values.depth, 0);

    const common = { optimization, includeDirs: values.include ?? [], env: io.env, groupBy: by } as const;
    const sides: CompareOptions =
      ref === undefined
        ? { ...common, before: positionals[0]!, after: positionals[1]! }
        : { ...common, after: positionals[0]!, gitRef: ref };
    if (topN !== undefined) sides.topN = topN;
    if (maxDepth !== undefined) sides.maxDepth = maxDepth;

    const result = await compareCircuits(sides);
    if (values.json) printJson(io, result);
    else io.stdout(formatDiffTable(result));
    return 0;
  },
};
