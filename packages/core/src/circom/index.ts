/**
 * Finds the circom binary and compiles a circuit to .r1cs + .sym in a temp dir.
 * circom is always called with execFile and an argument array, never a shell.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";

import { CircomLensError, CircomNotFoundError, CircomVersionError, CompileError, SourceFileError } from "../errors.js";
import { type Diagnostic, parseCircomDiagnostics } from "./diagnostics.js";

export type Optimization = "O0" | "O1" | "O2";

export interface CompileOptions {
  source: string;
  /** Default "O0": it keeps per-component attribution most faithful. O1/O2 match typical production builds. */
  optimization?: Optimization;
  /** Passed to circom as -l, for includes such as circomlib. */
  includeDirs?: readonly string[];
  /** Kill circom (and fail with CompileError) after this many ms; no limit when undefined. */
  timeoutMs?: number;
  /** Where CIRCOM_PATH is read from; defaults to process.env. */
  env?: Readonly<Record<string, string | undefined>>;
}

export interface CompileOutput {
  r1cs: Uint8Array;
  sym: string;
  circomVersion: string;
  optimization: Optimization;
  warnings: Diagnostic[];
}

const INSTALL_URL = "https://docs.circom.io/getting-started/installation/";
const MIN_VERSION = [2, 1, 0] as const;
const MAX_OUTPUT = 64 * 1024 * 1024;

interface RunResult {
  exitCode: number;
  output: string;
}

/** Run a binary; resolves with its exit code, rejects only when it cannot be started. */
function run(bin: string, args: readonly string[], timeoutMs: number | undefined): Promise<RunResult> {
  const options = { maxBuffer: MAX_OUTPUT, encoding: "utf8", killSignal: "SIGKILL", timeout: timeoutMs ?? 0 } as const;
  return new Promise((resolvePromise, reject) => {
    execFile(bin, args, options, (err, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`;
      if (err === null) return resolvePromise({ exitCode: 0, output });
      if (timeoutMs !== undefined && err.killed) {
        return reject(new CompileError(`circom did not finish within ${timeoutMs} ms and was stopped`, []));
      }
      if (typeof err.code === "number") return resolvePromise({ exitCode: err.code, output });
      if (err.code === "ENOENT" || err.code === "EACCES") {
        return reject(
          new CircomNotFoundError(
            `circom was not found or is not executable (tried "${bin}"). ` +
              `Install circom >= ${MIN_VERSION.join(".")} (${INSTALL_URL}) ` +
              `or set CIRCOM_PATH to the circom binary.`,
          ),
        );
      }
      if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return reject(new CompileError(`circom wrote more than ${MAX_OUTPUT / 1024 / 1024} MiB of output; aborted`, []));
      }
      if (err.signal) return resolvePromise({ exitCode: -1, output: `${output}\ncircom was terminated by ${err.signal}` });
      reject(err);
    });
  });
}

async function circomVersion(bin: string, timeoutMs: number | undefined): Promise<string> {
  const { output } = await run(bin, ["--version"], timeoutMs);
  const match = /circom compiler (\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match) {
    throw new CircomVersionError(
      `could not read the circom version from "${bin} --version". ` +
        `Install circom >= ${MIN_VERSION.join(".")} (${INSTALL_URL}) ` +
        `or set CIRCOM_PATH to the circom binary.`,
    );
  }
  const version = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (version[i]! > MIN_VERSION[i]!) break;
    if (version[i]! < MIN_VERSION[i]!) {
      throw new CircomVersionError(
        `circom ${version.join(".")} is too old; circom-lens needs >= ${MIN_VERSION.join(".")} (${INSTALL_URL})`,
      );
    }
  }
  return version.join(".");
}

function describeFailure(source: string, diagnostics: readonly Diagnostic[]): string {
  const first = diagnostics.find((d) => d.severity === "error");
  if (first === undefined) return `circom failed to compile ${source}`;
  const where = first.file === null ? "" : ` (${first.file}:${first.line}:${first.column})`;
  return `circom failed to compile ${source}: ${first.message}${where}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function makeOutDir(): Promise<string> {
  try {
    return await mkdtemp(join(tmpdir(), "circom-lens-"));
  } catch (err) {
    throw new CircomLensError(`could not create a temporary directory in ${tmpdir()}: ${errorMessage(err)}`);
  }
}

async function readOutput(path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    throw new CompileError(`circom exited successfully but did not write ${basename(path)}`, []);
  }
}

/** Compile `source` with circom into a temp dir and return the .r1cs bytes and .sym text. */
export async function compileCircuit(opts: CompileOptions): Promise<CompileOutput> {
  const env = opts.env ?? process.env;
  const bin = env.CIRCOM_PATH || "circom";
  const optimization = opts.optimization ?? "O0";
  const source = resolve(opts.source);
  const { timeoutMs } = opts;
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1)) {
    throw new RangeError(`timeoutMs must be a positive integer, got ${timeoutMs}`);
  }

  const info = await stat(source).catch(() => undefined);
  if (info === undefined || !info.isFile()) throw new SourceFileError(`no such circuit file: ${source}`);

  const version = await circomVersion(bin, timeoutMs);
  const outDir = await makeOutDir();
  try {
    const args = [source, "--r1cs", "--sym", `--${optimization}`, "-o", outDir];
    for (const dir of opts.includeDirs ?? []) args.push("-l", resolve(dir));
    const { exitCode, output } = await run(bin, args, timeoutMs);
    const diagnostics = parseCircomDiagnostics(output);

    if (exitCode !== 0) {
      const errors = diagnostics.filter((d) => d.severity === "error");
      // Keep the raw tail when circom failed without a parseable error, so the cause is not lost.
      const reported: Diagnostic[] =
        errors.length > 0
          ? errors
          : [{ severity: "error", code: null, message: output.trim().slice(-2000), file: null, line: null, column: null }];
      throw new CompileError(describeFailure(source, reported), reported);
    }

    const stem = basename(source, extname(source));
    return {
      r1cs: await readOutput(join(outDir, `${stem}.r1cs`)),
      sym: (await readOutput(join(outDir, `${stem}.sym`))).toString("utf8"),
      circomVersion: version,
      optimization,
      warnings: diagnostics.filter((d) => d.severity === "warning"),
    };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}
