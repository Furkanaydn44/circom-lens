/**
 * The action: diff each circuit against the pull request's base commit, then
 * report to the job summary, the step outputs and one sticky PR comment.
 */
import { execFile } from "node:child_process";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";

import { analyzeCircuit, CircomLensError, compareCircuits } from "@circom-lens/core";

import { ensureCircom } from "./circom.js";
import { upsertComment } from "./comment.js";
import { appendSummary, readPullRequest, setOutput, workflowCommand, type Env } from "./github.js";
import { readInputs } from "./inputs.js";
import { marker, renderReport, type CircuitReport } from "./markdown.js";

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

/** The base commit as a full SHA, fetched if this is a shallow checkout. */
async function baseCommit(workspace: string, ref: string): Promise<string> {
  const verify = () => git(workspace, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
  const local = await verify().catch(() => null);
  if (local) return local;
  const fetched = await succeeds(git(workspace, "fetch", "--no-tags", "--depth=1", "origin", ref));
  if (fetched) {
    const sha = await verify().catch(() => git(workspace, "rev-parse", "--verify", "FETCH_HEAD^{commit}"));
    if (sha) return sha;
  }
  throw new Error(`cannot fetch the base commit ${ref}; use actions/checkout with fetch-depth: 0`);
}

export async function run(env: Env, io: { log(line: string): void } = { log: (l) => console.log(l) }): Promise<RunResult> {
  const inputs = readInputs(env);
  const workspace = resolve(env["GITHUB_WORKSPACE"] || process.cwd());
  const pr = await readPullRequest(env);
  const baseRef = inputs.baseRef ?? pr?.baseSha;
  if (baseRef === undefined) throw new Error("not a pull_request event; set the base-ref input");
  const base = await baseCommit(workspace, baseRef);
  const head = pr?.headSha ?? (await git(workspace, "rev-parse", "HEAD"));
  const circom = await ensureCircom(env);
  const circomEnv = { ...env, CIRCOM_PATH: circom };
  const includeDirs = inputs.includeDirs.map((d) => resolve(workspace, d));

  const reports: CircuitReport[] = [];
  for (const path of inputs.circuits) {
    const absolute = resolve(workspace, path);
    const rel = relative(workspace, absolute);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      reports.push({ path, kind: "error", message: "the path is outside the workspace" });
      continue;
    }
    try {
      const top = await git(dirname(absolute), "rev-parse", "--show-toplevel");
      const inRepo = relative(top, absolute).split("\\").join("/");
      const existedAtBase = await succeeds(git(top, "cat-file", "-e", `${base}:${inRepo}`));
      if (!existedAtBase) {
        const analysis = await analyzeCircuit({
          source: absolute,
          includeDirs,
          optimization: inputs.optimization,
          env: circomEnv,
        });
        reports.push({ path, kind: "new", totals: analysis.totals });
        continue;
      }
      const diff = await compareCircuits({
        after: absolute,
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
    if (p === null) continue;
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
      const outcome = await upsertComment({
        apiUrl: env["GITHUB_API_URL"] || "https://api.github.com",
        token: inputs.token,
        pr,
        body: markdown,
        marker: marker(inputs.commentId),
      });
      io.log(outcome.kind === "skipped" ? workflowCommand("warning", outcome.reason) : `circom-lens: comment ${outcome.kind}: ${outcome.url}`);
    }
  }

  for (const p of problems) io.log(workflowCommand("error", p));
  return { reports, failed: problems.length > 0, markdown };
}
