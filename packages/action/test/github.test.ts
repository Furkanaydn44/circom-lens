import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { appendSummary, readPullRequest, setOutput, workflowCommand } from "../src/github.js";

async function tempFile(content = ""): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "circom-lens-action-"));
  const file = join(dir, "f");
  await writeFile(file, content);
  return file;
}

const prEvent = {
  number: 7,
  pull_request: { number: 7, base: { sha: "b".repeat(40) }, head: { sha: "h".repeat(40) } },
  repository: { name: "circuits", owner: { login: "alice" } },
};

describe("readPullRequest", () => {
  test("reads a pull_request event", async () => {
    const path = await tempFile(JSON.stringify(prEvent));
    expect(await readPullRequest({ GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: path })).toEqual({
      owner: "alice",
      repo: "circuits",
      number: 7,
      baseSha: "b".repeat(40),
      headSha: "h".repeat(40),
    });
  });

  test("pull_request_target reads the same way", async () => {
    const path = await tempFile(JSON.stringify(prEvent));
    expect(await readPullRequest({ GITHUB_EVENT_NAME: "pull_request_target", GITHUB_EVENT_PATH: path })).not.toBeNull();
  });

  test("other events and a missing event file give null", async () => {
    const path = await tempFile(JSON.stringify({ ref: "refs/heads/main" }));
    expect(await readPullRequest({ GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: path })).toBeNull();
    expect(await readPullRequest({})).toBeNull();
  });
});

describe("workflowCommand", () => {
  test("encodes %, CR and LF so the message cannot end the command", () => {
    expect(workflowCommand("warning", "50% done\r\nnext")).toBe("::warning::50%25 done%0D%0Anext");
    expect(workflowCommand("error", "x\n::set-output name=a::b")).toBe("::error::x%0A::set-output name=a::b");
  });
});

describe("setOutput", () => {
  test("appends a heredoc whose delimiter is not in the value", async () => {
    const file = await tempFile("earlier=1\n");
    await setOutput({ GITHUB_OUTPUT: file }, "report", "line 1\nline 2");
    const text = await readFile(file, "utf8");
    const m = /^earlier=1\nreport<<(\S+)\nline 1\nline 2\n\1\n$/.exec(text);
    expect(m).not.toBeNull();
    expect("line 1\nline 2").not.toContain(m![1]);
  });

  test("is a no-op without GITHUB_OUTPUT", async () => {
    await expect(setOutput({}, "a", "b")).resolves.toBeUndefined();
  });
});

describe("appendSummary", () => {
  test("appends to the summary file", async () => {
    const file = await tempFile("# before\n");
    await appendSummary({ GITHUB_STEP_SUMMARY: file }, "## report");
    expect(await readFile(file, "utf8")).toBe("# before\n## report\n");
  });

  test("is a no-op without GITHUB_STEP_SUMMARY", async () => {
    await expect(appendSummary({}, "x")).resolves.toBeUndefined();
  });
});
