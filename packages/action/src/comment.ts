/** One sticky pull request comment: found by its marker, updated in place, or created. */
import type { PullRequestContext } from "./github.js";

export type CommentOutcome = { kind: "created" | "updated"; url: string } | { kind: "skipped"; reason: string };

const PER_PAGE = 100;
const MAX_PAGES = 10;
const FORK_REASON = "the token cannot write comments (a pull request from a fork?); the report is in the job summary";

class Forbidden extends Error {}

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
      if (method !== "GET" && (res.status === 403 || res.status === 404)) throw new Forbidden();
      const text = (await res.text()).slice(0, 200);
      throw new Error(`GitHub API ${method} ${path} failed: ${res.status} ${text}`);
    }
    return (await res.json()) as T;
  };

  let existing: number | null = null;
  for (let page = 1; page <= MAX_PAGES && existing === null; page++) {
    const comments = await call<{ id: number; body?: string }[]>(
      "GET",
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=${PER_PAGE}&page=${page}`,
    );
    existing = comments.find((c) => (c.body ?? "").startsWith(opts.marker))?.id ?? null;
    if (comments.length < PER_PAGE) break;
  }

  try {
    if (existing !== null) {
      const c = await call<{ html_url: string }>("PATCH", `/repos/${owner}/${repo}/issues/comments/${existing}`, { body: opts.body });
      return { kind: "updated", url: c.html_url };
    }
    const c = await call<{ html_url: string }>("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, { body: opts.body });
    return { kind: "created", url: c.html_url };
  } catch (err) {
    if (err instanceof Forbidden) return { kind: "skipped", reason: FORK_REASON };
    throw err;
  }
}
