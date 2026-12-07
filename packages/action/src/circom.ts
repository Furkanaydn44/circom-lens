/**
 * Find circom, or install the pinned official release on a Linux x64 runner.
 * The download is checked against a pinned sha256 before it is made executable.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Env } from "./github.js";

const CIRCOM_VERSION = "v2.2.3";
const CIRCOM_URL = `https://github.com/iden3/circom/releases/download/${CIRCOM_VERSION}/circom-linux-amd64`;
const CIRCOM_SHA256 = "85342c7ff332d948df7c0c50ecf201e6129349aef550ce873f3c811b79fe53a3";
const INSTALL_HELP = "install circom (https://docs.circom.io/getting-started/installation/) in an earlier step, or set CIRCOM_PATH";

async function onPath(env: Env): Promise<boolean> {
  return promisify(execFile)("circom", ["--version"], { env: { ...env } }).then(
    () => true,
    () => false,
  );
}

/** The circom binary to run: CIRCOM_PATH, circom on PATH, or a verified download (Linux x64 only). */
export async function ensureCircom(env: Env, opts: { url?: string; sha256?: string; dir?: string } = {}): Promise<string> {
  const configured = env["CIRCOM_PATH"];
  if (configured !== undefined && configured !== "") return configured;
  if (await onPath(env)) return "circom";
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(`circom was not found; ${INSTALL_HELP}`);
  }

  const url = opts.url ?? CIRCOM_URL;
  const expected = opts.sha256 ?? CIRCOM_SHA256;
  const dir = opts.dir ?? join(env["RUNNER_TEMP"] || tmpdir(), "circom-lens-circom");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`downloading circom from ${url} failed: ${res.status}; ${INSTALL_HELP}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) {
    throw new Error(`circom download checksum mismatch (expected ${expected}, got ${actual}); ${INSTALL_HELP}`);
  }
  await mkdir(dir, { recursive: true });
  const path = join(dir, "circom");
  try {
    await writeFile(path, bytes);
    await chmod(path, 0o755);
  } catch (err) {
    await rm(path, { force: true });
    throw err;
  }
  return path;
}
