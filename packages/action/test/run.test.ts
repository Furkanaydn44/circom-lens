import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import { run } from "../src/run.js";

const exec = promisify(execFile);
const hasCircom = await exec(process.env.CIRCOM_PATH || "circom", ["--version"]).then(
  () => true,
  () => false,
);

const circuit = (n: number) => `pragma circom 2.0.0;
template Mul(n) {
    signal input a[n];
    signal output out;
    signal acc[n];
    acc[0] <== a[0];
    for (var i = 1; i < n; i++) {
        acc[i] <== acc[i - 1] * a[i];
    }
    out <== acc[n - 1];
}
component main = Mul(${n});
`;

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  return stdout.trim();
}

/** A repo whose base commit has Mul(2) and whose head has Mul(3) plus a new circuit. */
async function repo(baseCount = 2, headCount = 3) {
  const root = await mkdtemp(join(tmpdir(), "circom-lens-action-repo-"));
  await git(root, "init", "-q", "-b", "main");
  await mkdir(join(root, "circuits"));
  await writeFile(join(root, "circuits", "main.circom"), circuit(baseCount));
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "base");
  const base = await git(root, "rev-parse", "HEAD");
  await writeFile(join(root, "circuits", "main.circom"), circuit(headCount));
  await writeFile(join(root, "circuits", "new.circom"), circuit(4));
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "head");
  const head = await git(root, "rev-parse", "HEAD");
  return { root, base, head };
}

async function runnerEnv(workspace: string, base: string, head: string, inputs: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "circom-lens-action-runner-"));
  const event = join(dir, "event.json");
  await writeFile(
    event,
    JSON.stringify({
      pull_request: { number: 3, base: { sha: base }, head: { sha: head } },
      repository: { name: "r", owner: { login: "o" } },
    }),
  );
  const files = { output: join(dir, "output"), summary: join(dir, "summary") };
  await writeFile(files.output, "");
  await writeFile(files.summary, "");
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: workspace,
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: event,
    GITHUB_OUTPUT: files.output,
    GITHUB_STEP_SUMMARY: files.summary,
    INPUT_CIRCUITS: "circuits/main.circom\ncircuits/new.circom",
    INPUT_COMMENT: "false",
    "INPUT_GITHUB-TOKEN": "",
    ...inputs,
  };
  return { env, files };
}

const quiet = { log: () => {} };

describe.runIf(hasCircom)("run", () => {
  test("diffs a changed circuit, reports a new one, writes the summary and outputs", async () => {
    const { root, base, head } = await repo();
    const { env, files } = await runnerEnv(root, base, head, {});
    const result = await run(env, quiet);
    expect(result.failed).toBe(false);
    const [main, added] = result.reports;
    expect(main).toMatchObject({ path: "circuits/main.circom", kind: "diff" });
    expect(main!.kind === "diff" && main.diff.totalDelta.nonLinear).toBe(1);
    expect(added).toMatchObject({ path: "circuits/new.circom", kind: "new" });
    expect(await readFile(files.summary, "utf8")).toContain("<!-- circom-lens-action -->");
    const output = await readFile(files.output, "utf8");
    expect(output).toMatch(/^report<<\S+\n<!-- circom-lens-action -->/);
    expect(output).toMatch(/max-non-linear-percent<<\S+\n100\n/);
  });

  test("fails when non-linear constraints grow past the threshold", async () => {
    const { root, base, head } = await repo();
    const lines: string[] = [];
    const { env } = await runnerEnv(root, base, head, { "INPUT_FAIL-ON-INCREASE-PERCENT": "1" });
    const result = await run(env, { log: (l) => lines.push(l) });
    expect(result.failed).toBe(true);
    expect(lines.join("\n")).toContain("::error::circuits/main.circom: non-linear constraints grew by 100.0%25, more than 1%25");
  });

  test.each(["0", "10", "10000"])("growth from zero exceeds threshold %s", async (threshold) => {
    const { root, base, head } = await repo(1, 2);
    const { env, files } = await runnerEnv(root, base, head, { "INPUT_FAIL-ON-INCREASE-PERCENT": threshold });
    const lines: string[] = [];
    const result = await run(env, { log: (line) => lines.push(line) });
    expect(result.failed).toBe(true);
    expect(lines.join("\n")).toContain("::error::circuits/main.circom: non-linear constraints grew from 0 to 1");
    expect(await readFile(files.output, "utf8")).toMatch(/max-non-linear-percent<<\S+\n\n/);
  });

  test.each([
    [1, 1],
    [2, 1],
  ])("no growth (%i to %i factors) stays below a zero threshold", async (before, after) => {
    const { root, base, head } = await repo(before, after);
    const { env } = await runnerEnv(root, base, head, { "INPUT_FAIL-ON-INCREASE-PERCENT": "0" });
    expect((await run(env, quiet)).failed).toBe(false);
  });

  test("growth from zero remains informational without a threshold", async () => {
    const { root, base, head } = await repo(1, 2);
    const { env } = await runnerEnv(root, base, head, {});
    const result = await run(env, quiet);
    expect(result.failed).toBe(false);
    const main = result.reports[0];
    expect(main?.kind === "diff" && main.diff.totalDelta).toMatchObject({ nonLinear: 1, nonLinearPercent: null });
  });

  test("a circuit outside the workspace is an error report, not a crash", async () => {
    const { root, base, head } = await repo();
    const { env } = await runnerEnv(root, base, head, { INPUT_CIRCUITS: "../outside.circom" });
    const result = await run(env, quiet);
    expect(result.failed).toBe(true);
    expect(result.reports[0]).toEqual({
      path: "../outside.circom",
      kind: "error",
      message: "the path is outside the workspace",
    });
  });

  test("a missing circuit is an error report and the other circuits still run", async () => {
    const { root, base, head } = await repo();
    const { env } = await runnerEnv(root, base, head, { INPUT_CIRCUITS: "missing/x.circom\ncircuits/main.circom" });
    const result = await run(env, quiet);
    expect(result.reports[0]).toEqual({ path: "missing/x.circom", kind: "error", message: "the file does not exist" });
    expect(result.reports[1]).toMatchObject({ kind: "diff" });
  });

  test("a circuit in a nested repository (submodule) is an error, not a new circuit", async () => {
    const { root, base, head } = await repo();
    await mkdir(join(root, "vendor"));
    await git(join(root, "vendor"), "init", "-q");
    await writeFile(join(root, "vendor", "c.circom"), circuit(2));
    const { env } = await runnerEnv(root, base, head, { INPUT_CIRCUITS: "vendor/c.circom" });
    const result = await run(env, quiet);
    expect(result.reports[0]).toMatchObject({ kind: "error", message: expect.stringContaining("submodules are not supported") });
  });

  test("a directory whose name starts with two dots is inside the workspace", async () => {
    const { root, base, head } = await repo();
    await mkdir(join(root, "..foo"));
    await writeFile(join(root, "..foo", "c.circom"), circuit(2));
    const { env } = await runnerEnv(root, base, head, { INPUT_CIRCUITS: "..foo/c.circom" });
    const result = await run(env, quiet);
    expect(result.reports[0]).toMatchObject({ kind: "new" });
  });

  test("a symlink that leaves the workspace is outside it", async () => {
    const { root, base, head } = await repo();
    const elsewhere = await mkdtemp(join(tmpdir(), "circom-lens-action-elsewhere-"));
    await writeFile(join(elsewhere, "c.circom"), circuit(2));
    await symlink(join(elsewhere, "c.circom"), join(root, "circuits", "link.circom"));
    const { env } = await runnerEnv(root, base, head, { INPUT_CIRCUITS: "circuits/link.circom" });
    const result = await run(env, quiet);
    expect(result.reports[0]).toEqual({ path: "circuits/link.circom", kind: "error", message: "the path is outside the workspace" });
  });

  test("a failing comment API is a warning; circuit errors are still reported", async () => {
    const { root, base, head } = await repo();
    const lines: string[] = [];
    const { env } = await runnerEnv(root, base, head, {
      INPUT_CIRCUITS: "../outside.circom",
      INPUT_COMMENT: "true",
      "INPUT_GITHUB-TOKEN": "tok",
      GITHUB_API_URL: "http://127.0.0.1:1",
    });
    const result = await run(env, { log: (l) => lines.push(l) });
    expect(result.failed).toBe(true);
    expect(lines.some((l) => l.startsWith("::warning::could not post the comment"))).toBe(true);
    expect(lines).toContain("::error::../outside.circom: the path is outside the workspace");
  });

  test("fetches the base commit in a shallow clone", async () => {
    const { root, base, head } = await repo();
    const clone = await mkdtemp(join(tmpdir(), "circom-lens-action-clone-"));
    await exec("git", ["clone", "-q", "--depth", "1", `file://${root}`, clone]);
    await expect(git(clone, "cat-file", "-e", `${base}^{commit}`)).rejects.toThrow();
    const { env } = await runnerEnv(clone, base, head, {});
    const result = await run(env, quiet);
    expect(result.reports[0]).toMatchObject({ kind: "diff" });
  });

  test("a branch name as base-ref resolves through origin and keeps a full clone full", async () => {
    const { root, base, head } = await repo();
    await git(root, "branch", "base-branch", base);
    const clone = await mkdtemp(join(tmpdir(), "circom-lens-action-clone-"));
    await exec("git", ["clone", "-q", `file://${root}`, clone]);
    const { env } = await runnerEnv(clone, base, head, { "INPUT_BASE-REF": "base-branch" });
    const result = await run(env, quiet);
    expect(result.reports[0]).toMatchObject({ kind: "diff" });
    expect(await git(clone, "rev-parse", "--is-shallow-repository")).toBe("false");
  });

  test("a base-ref that cannot be fetched names git's reason", async () => {
    const { root, base, head } = await repo();
    const clone = await mkdtemp(join(tmpdir(), "circom-lens-action-clone-"));
    await exec("git", ["clone", "-q", `file://${root}`, clone]);
    const { env } = await runnerEnv(clone, base, head, { "INPUT_BASE-REF": "no-such-branch" });
    await expect(run(env, quiet)).rejects.toThrow(/cannot fetch the base commit no-such-branch: fatal: .*no-such-branch/);
  });

  test("without a pull request or base-ref it says what to set", async () => {
    const { root, base, head } = await repo();
    const { env } = await runnerEnv(root, base, head, {});
    await expect(run({ ...env, GITHUB_EVENT_NAME: "push" }, quiet)).rejects.toThrow("not a pull_request event; set the base-ref input");
  });
});
