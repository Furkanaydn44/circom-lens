/** Tool results: structured JSON plus a one-line summary, and errors as isError results. */
import { CircomLensError, CompileError } from "@circom-lens/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type ToolResult = CallToolResult;

const MAX_DIAGNOSTICS = 10;

/** content = [summary, compact JSON]; structuredContent = the result object. */
export function ok<T extends { summary: string }>(result: T): ToolResult {
  return {
    content: [
      { type: "text", text: result.summary },
      { type: "text", text: JSON.stringify(result) },
    ],
    structuredContent: result as unknown as Record<string, unknown>,
  };
}

function errorResult(text: string): ToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/**
 * CircomLensError -> its message plus up to 10 diagnostics. Anything else is a
 * bug: its stack goes to stderr (stdout carries the MCP protocol) and the agent
 * gets a short "internal error" message.
 */
export function fail(err: unknown): ToolResult {
  if (err instanceof CircomLensError) {
    const lines = [err.message];
    if (err instanceof CompileError) {
      for (const d of err.diagnostics.slice(0, MAX_DIAGNOSTICS)) {
        const where = d.file === null ? "" : `${d.file}:${d.line}:${d.column}: `;
        lines.push(`${where}${d.severity}${d.code === null ? "" : `[${d.code}]`}: ${d.message}`);
      }
      const more = err.diagnostics.length - MAX_DIAGNOSTICS;
      if (more > 0) lines.push(`... and ${more} more`);
    }
    return errorResult(lines.join("\n"));
  }
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`circom-lens-mcp: internal error: ${err instanceof Error ? (err.stack ?? message) : message}\n`);
  return errorResult(`internal error in circom-lens (please report): ${message}`);
}

/** Wrap a tool handler so every throw becomes fail(err). */
export function guarded<A>(handler: (args: A) => Promise<ToolResult>): (args: A) => Promise<ToolResult> {
  return async (args) => {
    try {
      return await handler(args);
    } catch (err) {
      return fail(err);
    }
  };
}
