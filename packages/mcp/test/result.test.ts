import { CompileError } from "@circom-lens/core";
import { afterEach, describe, expect, test, vi } from "vitest";

import { fail, ok } from "../src/result.js";

afterEach(() => vi.restoreAllMocks());

describe("ok", () => {
  test("puts the summary first, then compact JSON, and the object as structured content", () => {
    const r = ok({ summary: "s", n: 1 });
    expect(r.content).toEqual([
      { type: "text", text: "s" },
      { type: "text", text: '{"summary":"s","n":1}' },
    ]);
    expect(r.structuredContent).toEqual({ summary: "s", n: 1 });
    expect(r.isError).toBeUndefined();
  });
});

describe("fail", () => {
  test("a CircomLensError becomes its message plus bounded diagnostics", () => {
    const diagnostics = Array.from({ length: 12 }, (_, i) => ({
      severity: "error" as const,
      code: "P1012",
      message: `bad ${i}`,
      file: "/x/c.circom",
      line: i + 1,
      column: 2,
    }));
    const r = fail(new CompileError("circom failed to compile /x/c.circom: bad 0", diagnostics));
    expect(r.isError).toBe(true);
    const lines = (r.content[0] as { text: string }).text.split("\n");
    expect(lines[0]).toBe("circom failed to compile /x/c.circom: bad 0");
    expect(lines[1]).toBe("/x/c.circom:1:2: error[P1012]: bad 0");
    expect(lines).toHaveLength(1 + 10 + 1);
    expect(lines[11]).toBe("... and 2 more");
  });

  test("any other error is an internal error, logged to stderr and never to stdout", () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const r = fail(new Error("boom"));
    expect(r).toEqual({
      isError: true,
      content: [{ type: "text", text: "internal error in circom-lens (please report): boom" }],
    });
    expect(err).toHaveBeenCalled();
    expect(String(err.mock.calls[0]![0])).toContain("Error: boom");
    expect(out).not.toHaveBeenCalled();
  });
});
