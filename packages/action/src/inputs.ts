/**
 * Action inputs, read from the INPUT_<NAME> environment variables the runner
 * sets (name upper-cased, spaces to underscores, hyphens kept).
 */
import type { Optimization } from "@circom-lens/core";

export interface ActionInputs {
  /** Workspace-relative .circom paths, 1 to 20. */
  circuits: string[];
  includeDirs: string[];
  optimization: Optimization;
  groupBy: "template" | "instance";
  /** Changed rows shown per circuit, 1 to 50. */
  top: number;
  /** Explicit base commit; null means the pull request's base. */
  baseRef: string | null;
  comment: boolean;
  /** Distinguishes several sticky comments on one pull request; part of the marker. */
  commentId: string;
  failOnIncreasePercent: number | null;
  token: string;
}

/** An invalid input value; the message names the input. */
export class InputError extends Error {
  override name = "InputError";
}

type Env = Readonly<Record<string, string | undefined>>;

const MAX_CIRCUITS = 20;

function raw(env: Env, name: string): string {
  return (env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`] ?? "").trim();
}

function list(env: Env, name: string): string[] {
  return raw(env, name)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

function oneOf<T extends string>(env: Env, name: string, values: readonly T[], fallback: T): T {
  const value = raw(env, name);
  if (value === "") return fallback;
  if (!(values as readonly string[]).includes(value)) {
    throw new InputError(`${name} must be one of ${values.join(", ")}, got "${value}"`);
  }
  return value as T;
}

export function readInputs(env: Env): ActionInputs {
  const circuits = list(env, "circuits");
  if (circuits.length === 0) throw new InputError("circuits: list at least one .circom file");
  if (circuits.length > MAX_CIRCUITS) {
    throw new InputError(`circuits: at most ${MAX_CIRCUITS} files, got ${circuits.length}`);
  }

  const topRaw = raw(env, "top") || "10";
  const top = Number(topRaw);
  if (!/^\d+$/.test(topRaw) || top < 1 || top > 50) throw new InputError(`top must be an integer from 1 to 50, got "${topRaw}"`);

  const commentRaw = (raw(env, "comment") || "true").toLowerCase();
  if (commentRaw !== "true" && commentRaw !== "false") {
    throw new InputError(`comment must be true or false, got "${raw(env, "comment")}"`);
  }

  const commentId = raw(env, "comment-id");
  if (!/^[A-Za-z0-9._-]{0,64}$/.test(commentId)) {
    throw new InputError(`comment-id may use only letters, digits, ".", "_" and "-" (at most 64), got "${commentId}"`);
  }

  const failRaw = raw(env, "fail-on-increase-percent");
  let failOnIncreasePercent: number | null = null;
  if (failRaw !== "") {
    failOnIncreasePercent = Number(failRaw);
    if (!Number.isFinite(failOnIncreasePercent) || failOnIncreasePercent < 0) {
      throw new InputError(`fail-on-increase-percent must be a number >= 0, got "${failRaw}"`);
    }
  }

  const baseRef = raw(env, "base-ref");
  // A leading "-" would reach git as an option, not a ref.
  if (baseRef.startsWith("-")) throw new InputError(`base-ref must be a commit SHA or a ref name, got "${baseRef}"`);
  return {
    circuits,
    includeDirs: list(env, "include-dirs"),
    optimization: oneOf(env, "optimization", ["O0", "O1", "O2"] as const, "O0"),
    groupBy: oneOf(env, "group-by", ["template", "instance"] as const, "template"),
    top,
    baseRef: baseRef === "" ? null : baseRef,
    comment: commentRaw === "true",
    commentId,
    failOnIncreasePercent,
    token: raw(env, "github-token"),
  };
}
