/**
 * The action: diff each circuit against the pull request's base commit, then
 * report to the job summary, the step outputs and one sticky PR comment.
 */
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { analyzeCircuit, CircomLensError, compareCircuits } from "@circom-lens/core";

import { ensureCircom } from "./circom.js";
import { upsertComment } from "./comment.js";
import { appendSummary, type Env, readPullRequest, setOutput, workflowCommand } from "./github.js";
import { readInputs } from "./inputs.js";
import { type CircuitReport, marker, renderReport } from "./markdown.js";

export interface RunResult {
  reports: CircuitReport[];
  failed: boolean;
  markdown: string;
}

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["-C", cwd, ...args]);
  return stdout.trim();
}

const succeeds = (p: Promise<unknown>) =>
  p.then(
    () => true,
    () => false,
  );

/**
 * The base commit as a full SHA. Tries the ref, then origin/<ref>, then fetches it
 * (one commit deep only when the checkout is already shallow, so a full clone stays full).
 */
async function baseCommit(workspace: string, ref: string): Promise<string> {
  const verify = (r: string) => git(workspace, "rev-parse", "--verify", "--quiet", `${r}^{commit}`).catch(() => "");
  for (const candidate of [ref, `origin/${ref}`]) {
    const sha = await verify(candidate);
    if (sha) return sha;
  }
  const shallow = (await git(workspace, "rev-parse", "--is-shallow-repository")) === "true";
  try {
    await git(workspace, "fetch", "--no-tags", ...(shallow ? ["--depth=1"] : []), "--end-of-options", "origin", ref);
  } catch (err) {
    const reason = String((err as { stderr?: unknown }).stderr ?? "").trim() || (err as Error).message;
    throw new Error(
      `cannot fetch the base commit ${ref}: ${reason}; use a commit SHA or origin/<branch> as base-ref, or actions/checkout with fetch-depth: 0`,
    );
  }
  const sha = await verify("FETCH_HEAD");
  if (sha) return sha;
  throw new Error(`cannot fetch the base commit ${ref}; use actions/checkout with fetch-depth: 0`);
}

export async function run(env: Env, io: { log(line: string): void } = { log: (l) => console.log(l) }): Promise<RunResult> {
  const inputs = readInputs(env);
  const workspace = resolve(env.GITHUB_WORKSPACE || process.cwd());
  const pr = await readPullRequest(env);
  const baseRef = inputs.baseRef ?? pr?.baseSha;
  if (baseRef === undefined) throw new Error("not a pull_request event; set the base-ref input");
  const base = await baseCommit(workspace, baseRef);
  const head = pr?.headSha ?? (await git(workspace, "rev-parse", "HEAD"));
  const circom = await ensureCircom(env);
  const circomEnv = { ...env, CIRCOM_PATH: circom };
  const includeDirs = inputs.includeDirs.map((d) => resolve(workspace, d));

  const workspaceReal = await realpath(workspace);
  const inside = (root: string, p: string) => {
    const rel = relative(root, p);
    return !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel));
  };

  /** Where the circuit lives in git, or why it cannot be compared. */
  async function locate(path: string): Promise<{ absolute: string; top: string; isNew: boolean } | { error: string }> {
    const resolved = resolve(workspace, path);
    if (!inside(workspace, resolved)) return { error: "the path is outside the workspace" };
    let absolute: string;
    try {
      absolute = await realpath(resolved);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return { error: code === "ENOENT" || code === "ENOTDIR" ? "the file does not exist" : `cannot read the file (${code})` };
    }
    if (!inside(workspaceReal, absolute)) return { error: "the path is outside the workspace" };
    let top: string;
    try {
      top = await git(dirname(absolute), "rev-parse", "--show-toplevel");
    } catch {
      return { error: "the file is not in a git repository" };
    }
    if (!(await succeeds(git(top, "cat-file", "-e", `${base}^{commit}`)))) {
      return { error: "the base commit is not in the repository that contains this file (git submodules are not supported)" };
    }
    const inRepo = relative(top, absolute).split(sep).join("/");
    try {
      const listed = await git(top, "ls-tree", "--name-only", base, "--", inRepo);
      return { absolute, top, isNew: listed === "" };
    } catch (err) {
      return { error: `git cannot read the file at the base commit: ${String((err as { stderr?: unknown }).stderr ?? err).trim()}` };
    }
  }

  const reports: CircuitReport[] = [];
  for (const path of inputs.circuits) {
    const where = await locate(path);
    if ("error" in where) {
      reports.push({ path, kind: "error", message: where.error });
      continue;
    }
    try {
      if (where.isNew) {
        const analysis = await analyzeCircuit({
          source: where.absolute,
          includeDirs,
          optimization: inputs.optimization,
          env: circomEnv,
        });
        reports.push({ path, kind: "new", totals: analysis.totals });
        continue;
      }
      const diff = await compareCircuits({
        after: where.absolute,
        gitRef: base,
        includeDirs,
        optimization: inputs.optimization,
        groupBy: inputs.groupBy,
        topN: inputs.top,
        env: circomEnv,
      });
      reports.push({ path, kind: "diff", diff });
    } catch (err) {
      if (!(err instanceof CircomLensError)) throw err;
      reports.push({ path, kind: "error", message: err.message });
    }
  }

  const problems: string[] = [];
  let maxPercent: number | null = null;
  for (const r of reports) {
    if (r.kind === "error") problems.push(`${r.path}: ${r.message}`);
    if (r.kind !== "diff") continue;
    const p = r.diff.totalDelta.nonLinearPercent;
    if (p === null) {
      if (inputs.failOnIncreasePercent !== null && r.diff.totalDelta.nonLinear > 0) {
        problems.push(
          `${r.path}: non-linear constraints grew from 0 to ${r.diff.totalDelta.nonLinear}, exceeding the configured growth threshold`,
        );
      }
      continue;
    }
    maxPercent = maxPercent === null ? p : Math.max(maxPercent, p);
    if (inputs.failOnIncreasePercent !== null && p > inputs.failOnIncreasePercent) {
      problems.push(`${r.path}: non-linear constraints grew by ${p.toFixed(1)}%, more than ${inputs.failOnIncreasePercent}%`);
    }
  }

  const renderOpts = { commentId: inputs.commentId, baseSha: base, headSha: head, optimization: inputs.optimization };
  const markdown = renderReport(reports, renderOpts);
  await appendSummary(env, renderReport(reports, { ...renderOpts, maxLength: 1_000_000 }));
  await setOutput(env, "report", markdown);
  await setOutput(env, "max-non-linear-percent", maxPercent === null ? "" : String(maxPercent));

  if (inputs.comment && pr !== null) {
    if (inputs.token === "") {
      io.log(workflowCommand("warning", "no github-token; the report is only in the job summary"));
    } else {
      try {
        const outcome = await upsertComment({
          apiUrl: env.GITHUB_API_URL || "https://api.github.com",
          token: inputs.token,
          pr,
          body: markdown,
          marker: marker(inputs.commentId),
        });
        io.log(
          outcome.kind === "skipped" ? workflowCommand("warning", outcome.reason) : `circom-lens: comment ${outcome.kind}: ${outcome.url}`,
        );
      } catch (err) {
        // The comment is a convenience; the summary and outputs are already written.
        io.log(workflowCommand("warning", `could not post the comment: ${(err as Error).message}; the report is in the job summary`));
      }
    }
  }

  for (const p of problems) io.log(workflowCommand("error", p));
  return { reports, failed: problems.length > 0, markdown };
}
