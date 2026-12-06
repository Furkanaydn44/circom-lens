/** Input fields shared by the circuit tools (snake_case, as in CLAUDE.md §7). */
import { CircomLensError } from "@circom-lens/core";
import { z } from "zod";

/** The arguments are individually valid but do not fit together. */
export class ArgumentError extends CircomLensError {
  override name = "ArgumentError";
}

export const circuitInput = {
  path: z.string().min(1).describe("circuit file, relative to the server's root"),
  optimization: z
    .enum(["O0", "O1", "O2"])
    .default("O0")
    .describe("circom optimization level; O0 attributes constraints most faithfully"),
  include_dirs: z
    .array(z.string().min(1))
    .max(20)
    .default([])
    .describe("include paths for circom (-l), relative to the root, e.g. node_modules"),
};

export const viewInput = {
  top_n: z.number().int().min(1).max(100).default(15).describe("maximum rows"),
  max_depth: z.number().int().min(0).max(10).default(3).describe("deepest component level shown; main is 0"),
  group_by: z.enum(["instance", "template"]).default("instance"),
};
