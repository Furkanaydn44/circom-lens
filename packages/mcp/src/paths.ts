/**
 * Confines file access to the configured root. Paths are resolved against the
 * root and checked after realpath, so `..` and symlinks cannot leave it, and
 * every file a circuit includes must be inside the root too.
 */
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import { CircomLensError, scanSource, type Materialized } from "@circom-lens/core";

import type { ServerConfig } from "./config.js";

/** A path argument is missing or points outside the allowed root. */
export class PathError extends CircomLensError {
  override name = "PathError";
}

const WIDEN = "set CIRCOM_LENS_ROOT to widen it";

export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Resolve `p` against root, realpath it, and require it inside root. `what` names the argument in messages. */
export async function resolveInRoot(root: string, p: string, what: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(resolve(root, p));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new PathError(`no such file: ${p} (resolved against ${root})`);
    throw new PathError(`cannot access ${p}: ${(err as Error).message}`);
  }
  if (!isInside(root, real)) throw new PathError(`${what} ${p} is outside the allowed root ${root}; ${WIDEN}`);
  return real;
}

/** resolveInRoot for the circuit and its include dirs, then require every file the circuit includes to be inside root. */
export async function guardCircuit(
  config: ServerConfig,
  path: string,
  includeDirs: readonly string[],
): Promise<{ source: string; includeDirs: string[] }> {
  const source = await resolveInRoot(config.root, path, "path");
  const dirs: string[] = [];
  for (const d of includeDirs) dirs.push(await resolveInRoot(config.root, d, "include dir"));
  await guardIncludes(config.root, path, source, dirs, [config.root]);
  return { source, includeDirs: dirs };
}

/**
 * Scan `source` (shown as `path` in messages) and require it and every file it includes to be inside
 * one of `allowed` (real paths). Fails closed: an include the scanner cannot resolve might still be
 * resolved by circom, somewhere else.
 */
export async function guardIncludes(
  root: string,
  path: string,
  source: string,
  includeDirs: readonly string[],
  allowed: readonly string[],
): Promise<void> {
  const scan = await scanSource(source, includeDirs);
  const [missing] = scan.unresolvedIncludes;
  if (missing !== undefined) {
    throw new PathError(
      `circuit ${path} includes "${missing.include}" (from ${missing.from}), which was not found inside the ` +
        `allowed root ${root}; add its directory to include_dirs, or set CIRCOM_LENS_ROOT to widen the root`,
    );
  }
  for (const file of scan.files) {
    if (!allowed.some((a) => isInside(a, file))) {
      throw new PathError(`circuit ${path} includes ${file}, which is outside the allowed root ${root}; ${WIDEN}`);
    }
  }
}

/**
 * Guard for the "before" side of a git_ref diff: the materialized tree is checked like the working
 * copy. Allowed are the tree's counterpart of the root (the whole tree when the root contains the
 * repository) and the root itself (untracked include dirs such as node_modules stay in the working copy).
 */
export async function guardMaterialized(config: ServerConfig, path: string, old: Materialized): Promise<void> {
  const tree = await realpath(old.tree);
  const rootInTree = isInside(old.repo, config.root) ? join(tree, relative(old.repo, config.root)) : tree;
  await guardIncludes(config.root, path, old.source, old.includeDirs, [rootInTree, config.root]);
}
