/**
 * The runner side of a GitHub Action, without @actions/*: the pull request
 * event, step outputs, the job summary and workflow commands.
 */
import { randomBytes } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";

export type Env = Readonly<Record<string, string | undefined>>;

export interface PullRequestContext {
  owner: string;
  repo: string;
  number: number;
  baseSha: string;
  headSha: string;
}

interface PullRequestEvent {
  pull_request?: { number?: number; base?: { sha?: string }; head?: { sha?: string } };
  repository?: { name?: string; owner?: { login?: string } };
}

/** The pull request this run is for, or null when the event is not a pull request. */
export async function readPullRequest(env: Env): Promise<PullRequestContext | null> {
  const name = env["GITHUB_EVENT_NAME"];
  const path = env["GITHUB_EVENT_PATH"];
  if ((name !== "pull_request" && name !== "pull_request_target") || path === undefined) return null;
  const event = JSON.parse(await readFile(path, "utf8")) as PullRequestEvent;
  const pr = event.pull_request;
  const owner = event.repository?.owner?.login;
  const repo = event.repository?.name;
  if (pr?.number === undefined || !pr.base?.sha || !pr.head?.sha || !owner || !repo) return null;
  return { owner, repo, number: pr.number, baseSha: pr.base.sha, headSha: pr.head.sha };
}

/** A workflow command line; the message is encoded so it cannot end the command or start another. */
export function workflowCommand(kind: "error" | "warning" | "notice", message: string): string {
  const encoded = message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::${kind}::${encoded}`;
}

/** Set a step output (multi-line safe). Without GITHUB_OUTPUT, for example in a local run, it does nothing. */
export async function setOutput(env: Env, name: string, value: string): Promise<void> {
  const file = env["GITHUB_OUTPUT"];
  if (file === undefined || file === "") return;
  let delimiter: string;
  do delimiter = `ghadelimiter_${randomBytes(12).toString("hex")}`;
  while (value.includes(delimiter));
  await appendFile(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

/** Append Markdown to the job summary. Without GITHUB_STEP_SUMMARY it does nothing. */
export async function appendSummary(env: Env, markdown: string): Promise<void> {
  const file = env["GITHUB_STEP_SUMMARY"];
  if (file === undefined || file === "") return;
  await appendFile(file, `${markdown}\n`);
}
