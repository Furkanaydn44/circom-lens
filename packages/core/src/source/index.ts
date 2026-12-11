/**
 * A lexical scanner for .circom sources: it finds templates, the main
 * component's template, and which templates each component variable is
 * assigned. It is not a parser; the rules and blind spots are in
 * docs/decisions.md. Problems with includes are reported, never thrown.
 */
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";

import { SourceFileError } from "../errors.js";

export interface SourceScan {
  /** Template of `component main ... = T(...)`, or null when not found. */
  mainTemplate: string | null;
  /** Template name -> (component variable -> candidate template names, unique, source order). */
  templates: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
  /** Human-readable problems (unreadable include, ...). Never thrown. */
  issues: string[];
  /** Real paths of every file scanned, entry file first. */
  files: string[];
  /** Includes that were not found or could not be read; circom may still resolve them differently. */
  unresolvedIncludes: { include: string; from: string }[];
}

const IDENT = "[A-Za-z_$][\\w$]*";
// circom accepts `include"x";` with no space, so `\s*`, and the `;` is not required to match.
const INCLUDE_RE = /\binclude\s*"([^"]*)"/g;
const TEMPLATE_RE = new RegExp(`\\btemplate\\s+(?:(?:parallel|custom)\\s+)*(${IDENT})\\s*\\(`, "g");
const MAIN_RE = new RegExp(`\\bcomponent\\s+main\\b[^=;]*=\\s*(?:parallel\\s+)?(${IDENT})\\s*\\(`);
// `name` (not a field like `m.a`), optional `[...]` groups, then a lone `=`. The identifier must sit
// right before the `=`, which rules out `<==`, `==`, `<=`, `>=` and `!=`; `(?!=)` rules out `==`.
const ASSIGN_RE = new RegExp(`(?<![\\w$.])(${IDENT})\\s*(?:\\[[^\\]]*\\]\\s*)*=(?!=)\\s*(?:parallel\\s+)?(${IDENT})\\s*\\(`, "g");

/** Replace comments with spaces (newlines kept) and leave string literals intact. */
function stripComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      const stop = end < 0 ? text.length : end + 1;
      out += text.slice(i, stop);
      i = stop;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Index just past the brace block opening at `open`, or text.length when unbalanced. */
function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i + 1;
  }
  return text.length;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw err;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Scan `source` and every file it includes (resolved like circom: the file's directory, then `includeDirs`). */
export async function scanSource(source: string, includeDirs: readonly string[] = []): Promise<SourceScan> {
  const entry = resolve(source);
  let entryText: string;
  let entryReal: string;
  try {
    entryReal = await realpath(entry);
    entryText = await readFile(entryReal, "utf8");
  } catch (err) {
    throw new SourceFileError(`cannot read circuit source ${entry}: ${errorMessage(err)}`);
  }

  const issues: string[] = [];
  const unresolvedIncludes: { include: string; from: string }[] = [];
  const raw = new Map<string, Map<string, string[]>>();
  const visited = new Set<string>(); // insertion order = visit order
  let mainTemplate: string | null = null;

  // `dir` is where this file's includes are looked up. circom uses the directory of the main file *as
  // given* (not of its symlink target), and the real directory of every included file.
  const scanText = async (file: string, dir: string, text: string, isEntry: boolean): Promise<void> => {
    visited.add(file);
    const code = stripComments(text);
    if (isEntry) mainTemplate = MAIN_RE.exec(code)?.[1] ?? null;

    for (const m of code.matchAll(TEMPLATE_RE)) {
      const name = m[1]!;
      if (raw.has(name)) continue;
      const open = code.indexOf("{", m.index + m[0].length);
      if (open < 0) continue;
      const body = code.slice(open, blockEnd(code, open));
      const vars = new Map<string, string[]>();
      for (const a of body.matchAll(ASSIGN_RE)) {
        const list = vars.get(a[1]!) ?? [];
        if (!list.includes(a[2]!)) list.push(a[2]!);
        vars.set(a[1]!, list);
      }
      raw.set(name, vars);
    }

    for (const inc of code.matchAll(INCLUDE_RE)) {
      const target = inc[1]!;
      // Join without normalizing: `link/../x` must follow the symlink first and then `..`, as the
      // filesystem and circom do. A textual resolve() would drop `link/..` and check another file.
      const join = (dir: string) => (isAbsolute(target) ? target : `${dir}${sep}${target}`);
      const candidates = [join(dir), ...includeDirs.map(join)];
      const unresolved = () => unresolvedIncludes.push({ include: target, from: file });
      let found: string | undefined;
      try {
        for (const c of candidates) {
          if (await isFile(c)) {
            found = c;
            break;
          }
        }
      } catch (err) {
        issues.push(`include "${target}" from ${file} could not be read: ${errorMessage(err)}`);
        unresolved();
        continue;
      }
      if (found === undefined) {
        issues.push(`include "${target}" from ${file} not found`);
        unresolved();
        continue;
      }
      let real: string;
      let incText: string;
      try {
        real = await realpath(found);
        if (visited.has(real)) continue;
        incText = await readFile(real, "utf8");
      } catch (err) {
        issues.push(`include "${target}" from ${file} could not be read: ${errorMessage(err)}`);
        unresolved();
        continue;
      }
      await scanText(real, dirname(real), incText, false);
    }
  };
  await scanText(entryReal, dirname(entry), entryText, true);

  // Keep only assignments whose right-hand side is a known template; this drops function calls.
  const templates = new Map<string, Map<string, string[]>>();
  for (const [name, vars] of raw) {
    const kept = new Map<string, string[]>();
    for (const [v, candidates] of vars) {
      const known = candidates.filter((c) => raw.has(c));
      if (known.length > 0) kept.set(v, known);
    }
    templates.set(name, kept);
  }
  return { mainTemplate, templates, issues, files: [...visited], unresolvedIncludes };
}
