import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import { run } from "../src/run.js";

const exec = promisify(execFile);
const hasCircom = await exec(process.env["CIRCOM_PATH"] || "circom", ["--version"]).then(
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
async function repo() {
  const root = await mkdtemp(join(tmpdir(), "circom-lens-action-repo-"));
  await git(root, "init", "-q", "-b", "main");
  await mkdir(join(root, "circuits"));
  await writeFile(join(root, "circuits", "main.circom"), circuit(2));
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "base");
  const base = await git(root, "rev-parse", "HEAD");
  await writeFile(join(root, "circuits", "main.circom"), circuit(3));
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

  test("fetches the base commit in a shallow clone", async () => {
    const { root, base, head } = await repo();
    const clone = await mkdtemp(join(tmpdir(), "circom-lens-action-clone-"));
    await exec("git", ["clone", "-q", "--depth", "1", `file://${root}`, clone]);
    await expect(git(clone, "cat-file", "-e", `${base}^{commit}`)).rejects.toThrow();
    const { env } = await runnerEnv(clone, base, head, {});
    const result = await run(env, quiet);
    expect(result.reports[0]).toMatchObject({ kind: "diff" });
  });

  test("without a pull request or base-ref it says what to set", async () => {
    const { root, base, head } = await repo();
    const { env } = await runnerEnv(root, base, head, {});
    await expect(run({ ...env, GITHUB_EVENT_NAME: "push" }, quiet)).rejects.toThrow(
      "not a pull_request event; set the base-ref input",
    );
  });
});
