import { CircomLensError } from "@circom-lens/core";

import { UsageError, reportError, type Command, type Io } from "./args.js";
import { breakdown } from "./commands/breakdown.js";
import { cost } from "./commands/cost.js";
import { diff } from "./commands/diff.js";

export type { Io } from "./args.js";

const COMMANDS: Record<string, Command> = { breakdown, diff, cost };

const USAGE = `Usage:
  circom-lens breakdown <file.circom> [options]
  circom-lens diff <before.circom> <after.circom> [options]
  circom-lens diff <file.circom> --ref <git-ref> [options]
  circom-lens cost --system <groth16|fflonk|plonk> (--public-inputs N | <file.circom>) [options]

Run "circom-lens <command> --help" for a command's options.
`;

/** Run the CLI. Returns the exit code: 0 ok, 1 analysis failed, 2 usage error. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  const [name, ...rest] = argv;
  if (name === "-h" || name === "--help") {
    io.stdout(USAGE);
    return 0;
  }
  const command = name === undefined ? undefined : Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined) {
    io.stderr(`error: ${name === undefined ? "missing command" : `unknown command "${name}"`}\n\n${USAGE}`);
    return 2;
  }

  try {
    return await command.run(rest, io);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`error: ${err.message}\n\n${command.usage}`);
      return 2;
    }
    // Only our own, expected errors become exit code 1; anything else is a bug and should crash loudly.
    if (!(err instanceof CircomLensError)) throw err;
    reportError(err, io);
    return 1;
  }
}
