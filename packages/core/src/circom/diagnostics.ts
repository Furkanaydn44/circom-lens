/**
 * Parser for circom's error/warning output (codespan-style), e.g.
 *
 *   error[P1012]: illegal expression
 *     ┌─ "/abs/path/broken.circom":6:5
 *     ...
 *   error[P1014]:  The file lib.circom to be included has not been found
 *    = Consider using compilation option -l to indicate include paths
 *
 * circom colors its output even without a TTY, so ANSI escapes are stripped first.
 */

export interface Diagnostic {
  severity: "error" | "warning";
  /** circom's code such as "P1012" or "CA01". */
  code: string | null;
  /** The message, with any "= hint" lines appended after "; ". */
  message: string;
  file: string | null;
  line: number | null;
  column: number | null;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips the ANSI colour codes circom prints
const ANSI = /\x1b\[[0-9;]*m/g;
const HEADER = /^(error|warning)(?:\[([A-Za-z0-9]+)\])?:\s*(.*)$/;
const LOCATION = /┌─\s*"?([^"]+?)"?:(\d+):(\d+)\s*$/;
const NOTE = /^\s*=\s+(.*)$/;

export function parseCircomDiagnostics(output: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  let current: Diagnostic | undefined;
  for (const raw of output.replace(ANSI, "").split(/\r?\n/)) {
    const header = HEADER.exec(raw);
    if (header) {
      current = {
        severity: header[1] as Diagnostic["severity"],
        code: header[2] ?? null,
        message: header[3]!.trim(),
        file: null,
        line: null,
        column: null,
      };
      diagnostics.push(current);
      continue;
    }
    if (current === undefined) continue;
    const location = LOCATION.exec(raw);
    if (location && current.file === null) {
      current.file = location[1]!;
      current.line = Number(location[2]);
      current.column = Number(location[3]);
      continue;
    }
    const note = NOTE.exec(raw);
    if (note) current.message += `; ${note[1]!.trim()}`;
  }
  return diagnostics;
}
