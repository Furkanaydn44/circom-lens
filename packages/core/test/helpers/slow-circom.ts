import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Write a fake circom into `dir` that answers --version and then hangs; returns its path. */
export async function writeSlowCircom(dir: string): Promise<string> {
  const path = join(dir, "slow-circom");
  await writeFile(path, '#!/bin/sh\n[ "$1" = "--version" ] && { echo "circom compiler 2.2.3"; exit 0; }\nsleep 5\n');
  await chmod(path, 0o755);
  return path;
}
