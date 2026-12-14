/** Argument helpers and error reporting shared by every command. */
import { type ParseArgsOptionsConfig, parseArgs } from "node:util";

import { type CircomLensError, CompileError, type Optimization } from "@circom-lens/core";

export interface Io {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Readonly<Record<string, string | undefined>>;
}

/** A command's entry point: returns the exit code, throws UsageError or CircomLensError. */
export interface Command {
  usage: string;
  run(argv: readonly string[], io: Io): Promise<number>;
}

/** Bad command-line input; the dispatcher prints it with the command's usage and exits 2. */
export class UsageError extends Error {}

export const OPTIMIZATION_OPTIONS = {
  O0: { type: "boolean" },
  O1: { type: "boolean" },
  O2: { type: "boolean" },
} as const satisfies ParseArgsOptionsConfig;

export const OPTIMIZATION_HELP = "  --O0 | --O1 | --O2   circom optimization level (default --O0, most faithful attribution)";

/** parseArgs with positionals allowed; its TypeErrors (unknown option, missing value) become UsageErrors. */
export function parse<T extends ParseArgsOptionsConfig>(argv: readonly string[], options: T) {
  try {
    return parseArgs({ args: [...argv], allowPositionals: true, options });
  } catch (err) {
    if (err instanceof TypeError) throw new UsageError(err.message);
    throw err;
  }
}

export function integerOption(name: string, raw: string | undefined, min: number): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min) throw new UsageError(`--${name} must be an integer >= ${min}, got "${raw}"`);
  if (!Number.isSafeInteger(value)) {
    throw new UsageError(`--${name} must be a safe integer <= ${Number.MAX_SAFE_INTEGER}, got "${raw}"`);
  }
  return value;
}

export function optimizationOf(values: { O0?: boolean; O1?: boolean; O2?: boolean }): Optimization {
  const levels = (["O0", "O1", "O2"] as const).filter((o) => values[o]);
  if (levels.length > 1) throw new UsageError("use only one of --O0, --O1, --O2");
  return levels[0] ?? "O0";
}

export function printJson(io: Io, value: unknown): void {
  io.stdout(`${JSON.stringify(value, null, 2)}\n`);
}

const MAX_DIAGNOSTICS = 10;

export function reportError(err: CircomLensError, io: Io): void {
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
