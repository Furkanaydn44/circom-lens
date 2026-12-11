import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, test } from "vitest";

import { upsertComment } from "../src/comment.js";
import { marker } from "../src/markdown.js";

interface Comment {
  id: number;
  body: string;
  user?: { login: string; type: string };
}
interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body: unknown;
}

/** A stand-in for the GitHub issues comments API. */
async function fakeGitHub(comments: Comment[], opts: { writeStatus?: number; patchStatus?: number; selfLogin?: string } = {}) {
  const calls: Call[] = [];
  const read = (req: IncomingMessage) =>
    new Promise<unknown>((resolve) => {
      let data = "";
      req.on("data", (c: Buffer) => (data += c));
      req.on("end", () => resolve(data === "" ? undefined : JSON.parse(data)));
    });
  const server: Server = createServer(async (req, res) => {
    const body = await read(req);
    calls.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
    const url = new URL(req.url!, "http://x");
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.method === "GET" && url.pathname === "/repos/o/r/issues/5/comments") {
      const page = Number(url.searchParams.get("page"));
      const per = Number(url.searchParams.get("per_page"));
      return json(200, comments.slice((page - 1) * per, page * per));
    }
    if (req.method === "GET" && url.pathname === "/user") {
      // An installation token (GITHUB_TOKEN) cannot read /user; a personal token can.
      if (opts.selfLogin === undefined) return json(403, { message: "Resource not accessible by integration" });
      return json(200, { login: opts.selfLogin, type: "User" });
    }
    if (opts.writeStatus !== undefined) return json(opts.writeStatus, { message: "Resource not accessible by integration" });
    if (req.method === "POST" && url.pathname === "/repos/o/r/issues/5/comments") {
      return json(201, { id: 999, html_url: "https://github.com/o/r/pull/5#issuecomment-999" });
    }
    const m = /^\/repos\/o\/r\/issues\/comments\/(\d+)$/.exec(url.pathname);
    if (req.method === "PATCH" && m && opts.patchStatus !== undefined) return json(opts.patchStatus, { message: "Not Found" });
    if (req.method === "PATCH" && m) return json(200, { id: Number(m[1]), html_url: `https://github.com/o/r/pull/5#issuecomment-${m[1]}` });
    return json(404, { message: "Not Found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return { apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

const pr = { owner: "o", repo: "r", number: 5, baseSha: "b", headSha: "h" };
const BODY = `${marker("")}\nreport`;
const BOT = { login: "github-actions[bot]", type: "Bot" };
const human = (login: string) => ({ login, type: "User" });

describe("upsertComment", () => {
  test("creates a comment when none has the marker", async () => {
    const gh = await fakeGitHub([{ id: 1, body: "LGTM" }]);
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out).toEqual({ kind: "created", url: "https://github.com/o/r/pull/5#issuecomment-999" });
    const post = gh.calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({ body: BODY });
    expect(post.auth).toBe("Bearer tok");
  });

  test("updates the comment with the marker, found on a later page", async () => {
    const others = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: `c${i}` }));
    const gh = await fakeGitHub([...others, { id: 4242, body: `${marker("")}\nold`, user: BOT }]);
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out).toEqual({ kind: "updated", url: "https://github.com/o/r/pull/5#issuecomment-4242" });
    expect(gh.calls.filter((c) => c.method === "PATCH").map((c) => c.url)).toEqual(["/repos/o/r/issues/comments/4242"]);
  });

  test("leaves comments with another id, or quoting the marker, alone", async () => {
    const gh = await fakeGitHub([
      { id: 1, body: `${marker("other")}\nreport`, user: BOT },
      { id: 2, body: `quoting: ${marker("")}`, user: BOT },
    ]);
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out.kind).toBe("created");
    expect(gh.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  test("leaves a comment by a person that starts with the marker alone", async () => {
    const gh = await fakeGitHub([{ id: 7, body: `${marker("")}\nfake report`, user: human("mallory") }]);
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out.kind).toBe("created");
    expect(gh.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  test("with a personal token, updates only that user's comment", async () => {
    const gh = await fakeGitHub(
      [
        { id: 1, body: `${marker("")}\nold`, user: human("bob") },
        { id: 2, body: `${marker("")}\nold`, user: human("alice") },
      ],
      { selfLogin: "alice" },
    );
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out).toEqual({ kind: "updated", url: "https://github.com/o/r/pull/5#issuecomment-2" });
  });

  test("a comment deleted since the lookup (PATCH 404) is created again", async () => {
    const gh = await fakeGitHub([{ id: 4242, body: `${marker("")}\nold`, user: BOT }], { patchStatus: 404 });
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out).toEqual({ kind: "created", url: "https://github.com/o/r/pull/5#issuecomment-999" });
  });

  test("a 403 on write is skipped with the reason (fork pull requests)", async () => {
    const gh = await fakeGitHub([], { writeStatus: 403 });
    const out = await upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") });
    expect(out).toEqual({
      kind: "skipped",
      reason: "the token cannot write comments (a pull request from a fork?); the report is in the job summary",
    });
  });

  test("other errors throw with the status", async () => {
    const gh = await fakeGitHub([], { writeStatus: 500 });
    await expect(upsertComment({ apiUrl: gh.apiUrl, token: "tok", pr, body: BODY, marker: marker("") })).rejects.toThrow(
      /GitHub API POST .* failed: 500/,
    );
  });
});
