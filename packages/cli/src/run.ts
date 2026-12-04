import { parseArgs } from "node:util";

import {
  CircomLensError,
  CompileError,
  analyzeCircuit,
  constraintBreakdown,
  templateBreakdown,
  type Optimization,
} from "@circom-lens/core";

import { formatBreakdownTable, formatTemplateTable } from "./format.js";

export interface Io {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Readonly<Record<string, string | undefined>>;
}

const USAGE = `Usage:
  circom-lens breakdown <file.circom> [options]

Options:
  --O0 | --O1 | --O2   circom optimization level (default --O0, most faithful attribution)
  --top N              show at most N components (default 15)
  --depth N            show components down to depth N, main = 0 (default 3)
  --by instance|template
                       group by component instance (default) or by template
  -l, --include DIR    add an include path for circom (repeatable)
  --json               print the result as JSON
  -h, --help           show this help
`;

const MAX_DIAGNOSTICS = 10;

class UsageError extends Error {}

function integerOption(name: string, raw: string | undefined, min: number): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min) throw new UsageError(`--${name} must be an integer >= ${min}, got "${raw}"`);
  return value;
}

function parse(argv: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        O0: { type: "boolean" },
        O1: { type: "boolean" },
        O2: { type: "boolean" },
        top: { type: "string" },
        depth: { type: "string" },
        by: { type: "string" },
        include: { type: "string", short: "l", multiple: true },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    // parseArgs reports unknown options and missing values as TypeErrors.
    if (err instanceof TypeError) throw new UsageError(err.message);
    throw err;
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };

  const [command, source, ...extra] = positionals;
  if (command !== "breakdown") throw new UsageError(command === undefined ? "missing command" : `unknown command "${command}"`);
  if (source === undefined) throw new UsageError("missing <file.circom>");
  if (extra.length > 0) throw new UsageError(`unexpected argument "${extra[0]}"`);

  const levels = (["O0", "O1", "O2"] as const).filter((o) => values[o]);
  if (levels.length > 1) throw new UsageError("use only one of --O0, --O1, --O2");
  const optimization: Optimization = levels[0] ?? "O0";
  const by = values.by ?? "instance";
  if (by !== "instance" && by !== "template") throw new UsageError(`--by must be "instance" or "template", got "${by}"`);

  return {
    help: false as const,
    source,
    optimization,
    includeDirs: values.include ?? [],
    by,
    json: values.json ?? false,
    topN: integerOption("top", values.top, 1),
    maxDepth: integerOption("depth", values.depth, 0),
  };
}

function reportError(err: CircomLensError, io: Io): void {
  io.stderr(`error: ${err.message}\n`);
  if (err instanceof CompileError) {
    for (const d of err.diagnostics.slice(0, MAX_DIAGNOSTICS)) {
      const where = d.file === null ? "" : `${d.file}:${d.line}:${d.column}: `;
      const code = d.code === null ? "" : `[${d.code}]`;
      io.stderr(`  ${where}${d.severity}${code}: ${d.message}\n`);
    }
    const more = err.diagnostics.length - MAX_DIAGNOSTICS;
    if (more > 0) io.stderr(`  ... and ${more} more\n`);
  }
}

/** Run the CLI. Returns the exit code: 0 ok, 1 analysis failed, 2 usage error. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  let args;
  try {
    args = parse(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    io.stderr(`error: ${err.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    io.stdout(USAGE);
    return 0;
  }

  try {
    const analysis = await analyzeCircuit({
      source: args.source,
      optimization: args.optimization,
      includeDirs: args.includeDirs,
      env: io.env,
    });
    const breakdownOpts: { topN?: number; maxDepth?: number } = {};
    if (args.topN !== undefined) breakdownOpts.topN = args.topN;
    if (args.by === "template") {
      // --depth does not apply to template groups.
      const result = templateBreakdown(analysis, breakdownOpts);
      io.stdout(args.json ? `${JSON.stringify(result, null, 2)}\n` : formatTemplateTable(result));
      return 0;
    }
    if (args.maxDepth !== undefined) breakdownOpts.maxDepth = args.maxDepth;
    const result = constraintBreakdown(analysis, breakdownOpts);
    io.stdout(args.json ? `${JSON.stringify(result, null, 2)}\n` : formatBreakdownTable(result));
    return 0;
  } catch (err) {
    // Only our own, expected errors become exit code 1; anything else is a bug and should crash loudly.
    if (!(err instanceof CircomLensError)) throw err;
    reportError(err, io);
    return 1;
  }
}
