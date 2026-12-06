/** Server configuration from the environment: the file-access root and the circom timeout. */
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";

import { CircomLensError } from "@circom-lens/core";

export interface ServerConfig {
  /** Every file the server reads must be inside this directory (a real path). */
  root: string;
  /** circom is stopped after this many milliseconds. */
  timeoutMs: number;
  /** Passed to core (CIRCOM_PATH is read from it). */
  env: Readonly<Record<string, string | undefined>>;
}

/** The environment is invalid (bad timeout, missing root). */
export class ConfigError extends CircomLensError {
  override name = "ConfigError";
}

const DEFAULT_TIMEOUT_MS = 120_000;

/** root = realpath(CIRCOM_LENS_ROOT ?? cwd); timeoutMs = CIRCOM_LENS_TIMEOUT_MS ?? 120000 (integer >= 1000). */
export async function readConfig(env: Readonly<Record<string, string | undefined>>, cwd: string): Promise<ServerConfig> {
  const rawTimeout = env["CIRCOM_LENS_TIMEOUT_MS"];
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (rawTimeout !== undefined) {
    timeoutMs = Number(rawTimeout);
    if (!/^\d+$/.test(rawTimeout) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000) {
      throw new ConfigError(`CIRCOM_LENS_TIMEOUT_MS must be an integer >= 1000, got "${rawTimeout}"`);
    }
  }
  const rawRoot = env["CIRCOM_LENS_ROOT"];
  const wanted = resolve(cwd, rawRoot ?? ".");
  let root: string;
  try {
    root = await realpath(wanted);
  } catch (err) {
    throw new ConfigError(`CIRCOM_LENS_ROOT ${rawRoot ?? wanted} does not exist (${(err as Error).message})`);
  }
  // Clients that do not start servers in the project (Claude Desktop) often use / or the home
  // directory; confining to those would silently confine to nothing. An explicit root is allowed.
  if (rawRoot === undefined && (root === "/" || root === (await realHome(env)))) {
    throw new ConfigError(
      `the working directory ${root} is too broad to be the allowed root; set CIRCOM_LENS_ROOT to your circuits' directory`,
    );
  }
  return { root, timeoutMs, env };
}

async function realHome(env: Readonly<Record<string, string | undefined>>): Promise<string | undefined> {
  const home = env["HOME"] ?? homedir();
  try {
    return await realpath(home);
  } catch (err) {
    // A missing home directory cannot be the root; anything else is unexpected.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}
