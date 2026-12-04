/**
 * Materializes a circuit as it was at a git ref, into a temp dir, without
 * touching the repository's working copy, index or worktree list. git and tar
 * run through execFile with argument arrays; the ref is validated before use.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { CircomLensError, GitRefError } from "../errors.js";

export interface Materialized {
  /** The circuit inside the materialized tree. */
  source: string;
  /** Include dirs inside the repository, remapped into the tree when they exist there. */
  includeDirs: string[];
  /** "<path relative to the repo root>@<ref>", for display. */
  label: string;
  cleanup(): Promise<void>;
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(bin: string, args: readonly string[]): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    execFile(bin, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err === null) return resolvePromise({ code: 0, stdout, stderr });
      if (typeof err.code === "number") return resolvePromise({ code: err.code, stdout, stderr });
      if (err.code === "ENOENT") return reject(new GitRefError(`${bin} was not found on PATH; it is needed for --ref`));
      reject(err);
    });
  });
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** Extract the repository tree at `ref` into a temp dir and point at `source` inside it. */
export async function materializeAtRef(opts: {
  source: string;
  ref: string;
  includeDirs?: readonly string[];
}): Promise<Materialized> {
  const { ref } = opts;
  if (ref === "" || ref.startsWith("-")) throw new GitRefError(`invalid git ref "${ref}"`);

  // Resolve the directory, not the file: the file may be absent from the working copy.
  const absolute = resolve(opts.source);
  let dir: string;
  try {
    dir = await realpath(dirname(absolute));
  } catch (err) {
    throw new GitRefError(`cannot resolve ${dirname(absolute)}: ${(err as Error).message}`);
  }
  const file = join(dir, basename(absolute));

  const top = await run("git", ["-C", dir, "rev-parse", "--show-toplevel"]);
  if (top.code !== 0) throw new GitRefError(`${file} is not inside a git repository`);
  const root = await realpath(top.stdout.trim());
  const rel = relative(root, file).split(sep).join("/");

  const commit = await run("git", ["-C", root, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  if (commit.code !== 0) throw new GitRefError(`unknown git ref "${ref}"`);
  const sha = commit.stdout.trim();

  const present = await run("git", ["-C", root, "cat-file", "-e", `${sha}:${rel}`]);
  if (present.code !== 0) throw new GitRefError(`${rel} does not exist at ${ref}`);

  let tmp: string;
  try {
    tmp = await mkdtemp(join(tmpdir(), "circom-lens-ref-"));
  } catch (err) {
    throw new CircomLensError(`could not create a temporary directory in ${tmpdir()}: ${(err as Error).message}`);
  }
  const cleanup = () => rm(tmp, { recursive: true, force: true });
  try {
    const tree = join(tmp, "tree");
    await mkdir(tree);
    const tarball = join(tmp, "tree.tar");
    const archive = await run("git", ["-C", root, "archive", "--format=tar", "-o", tarball, sha]);
    if (archive.code !== 0) throw new GitRefError(`git archive failed for ${ref}: ${archive.stderr.trim()}`);
    const untar = await run("tar", ["-xf", tarball, "-C", tree]);
    if (untar.code !== 0) throw new GitRefError(`could not extract ${ref}: ${untar.stderr.trim()}`);

    const includeDirs: string[] = [];
    for (const d of opts.includeDirs ?? []) {
      const abs = resolve(d);
      const real = (await exists(abs)) ? await realpath(abs) : abs;
      const mapped = join(tree, relative(root, real));
      includeDirs.push(isInside(root, real) && (await exists(mapped)) ? mapped : abs);
    }
    return { source: join(tree, ...rel.split("/")), includeDirs, label: `${rel}@${ref}`, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
