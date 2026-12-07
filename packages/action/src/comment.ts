/** One sticky pull request comment: found by its marker, updated in place, or created. */
import type { PullRequestContext } from "./github.js";

export type CommentOutcome = { kind: "created" | "updated"; url: string } | { kind: "skipped"; reason: string };

const PER_PAGE = 100;
const MAX_PAGES = 10;
const FORK_REASON = "the token cannot write comments (a pull request from a fork?); the report is in the job summary";

/** A 403 or 404 on a write: the token may not write here, or the comment is gone. */
class WriteRefused extends Error {
  constructor(readonly status: number) {
    super(`write refused: ${status}`);
  }
}

export async function upsertComment(opts: {
  apiUrl: string;
  token: string;
  pr: PullRequestContext;
  body: string;
  marker: string;
}): Promise<CommentOutcome> {
  const { owner, repo, number } = opts.pr;
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${opts.apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "circom-lens-action",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      if (method !== "GET" && (res.status === 403 || res.status === 404)) throw new WriteRefused(res.status);
      const text = (await res.text()).slice(0, 200);
      throw new Error(`GitHub API ${method} ${path} failed: ${res.status} ${text}`);
    }
    return (await res.json()) as T;
  };

  // Only our own comment is ours to update: anyone can post a body that starts with the marker.
  // A personal token can read /user; an installation token (GITHUB_TOKEN or an app) cannot,
  // and then the comment's author is a bot.
  let self: string | null;
  try {
    self = (await call<{ login: string }>("GET", "/user")).login;
  } catch {
    self = null; // expected for installation tokens, see above
  }
  const isMine = (user: { login?: string; type?: string } | null | undefined): boolean =>
    self !== null ? user?.login === self : user?.type === "Bot";

  let existing: number | null = null;
  for (let page = 1; page <= MAX_PAGES && existing === null; page++) {
    const comments = await call<{ id: number; body?: string; user?: { login?: string; type?: string } | null }[]>(
      "GET",
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=${PER_PAGE}&page=${page}`,
    );
    existing = comments.find((c) => (c.body ?? "").startsWith(opts.marker) && isMine(c.user))?.id ?? null;
    if (comments.length < PER_PAGE) break;
  }

  try {
    if (existing !== null) {
      try {
        const c = await call<{ html_url: string }>("PATCH", `/repos/${owner}/${repo}/issues/comments/${existing}`, { body: opts.body });
        return { kind: "updated", url: c.html_url };
      } catch (err) {
        // 404: deleted since the lookup, so create it again below.
        if (!(err instanceof WriteRefused && err.status === 404)) throw err;
      }
    }
    const c = await call<{ html_url: string }>("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, { body: opts.body });
    return { kind: "created", url: c.html_url };
  } catch (err) {
    if (err instanceof WriteRefused) return { kind: "skipped", reason: FORK_REASON };
    throw err;
  }
}
