// src/inputs.ts
var InputError = class extends Error {
  name = "InputError";
};
var MAX_CIRCUITS = 20;
function raw(env, name) {
  return (env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`] ?? "").trim();
}
function list(env, name) {
  return raw(env, name).split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}
function oneOf(env, name, values, fallback) {
  const value = raw(env, name);
  if (value === "") return fallback;
  if (!values.includes(value)) {
    throw new InputError(`${name} must be one of ${values.join(", ")}, got "${value}"`);
  }
  return value;
}
function readInputs(env) {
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
  let failOnIncreasePercent = null;
  if (failRaw !== "") {
    failOnIncreasePercent = Number(failRaw);
    if (!Number.isFinite(failOnIncreasePercent) || failOnIncreasePercent < 0) {
      throw new InputError(`fail-on-increase-percent must be a number >= 0, got "${failRaw}"`);
    }
  }
  const baseRef = raw(env, "base-ref");
  return {
    circuits,
    includeDirs: list(env, "include-dirs"),
    optimization: oneOf(env, "optimization", ["O0", "O1", "O2"], "O0"),
    groupBy: oneOf(env, "group-by", ["template", "instance"], "template"),
    top,
    baseRef: baseRef === "" ? null : baseRef,
    comment: commentRaw === "true",
    commentId,
    failOnIncreasePercent,
    token: raw(env, "github-token")
  };
}

// src/main.ts
readInputs(process.env);
