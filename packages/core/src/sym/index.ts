/**
 * Parser for circom's --sym output: one signal per line,
 *     labelId,wireId,componentId,qualifiedName      e.g. "5,5,0,main.m.c"
 * wireId is -1 when the optimizer eliminated the signal. Label 0 (the constant
 * one) is not listed. componentId identifies a template instantiation
 * (template + parameters), not a component instance: see docs/decisions.md.
 */
import { SymFormatError } from "../errors.js";
import type { R1cs } from "../r1cs/index.js";

export interface SymEntry {
  labelId: number;
  /** null: the signal has no wire (eliminated by the optimizer). */
  wireId: number | null;
  componentId: number;
  /** Dotted path such as "main.hasher.in[0]". */
  name: string;
}

const INTEGER = /^-?\d+$/;

function parseId(raw: string, lineNo: number): number {
  const value = Number(raw);
  if (!INTEGER.test(raw) || !Number.isSafeInteger(value)) {
    throw new SymFormatError(`line ${lineNo}: id field "${raw}" is not an integer`);
  }
  return value;
}

/** Parse the contents of a .sym file. Throws SymFormatError on malformed lines. */
export function parseSym(text: string): SymEntry[] {
  const entries: SymEntry[] = [];
  const seenLabels = new Set<number>();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i]!.replace(/\r$/, "");
    if (line.trim() === "") continue;

    // Split into at most four fields so a name containing a comma stays intact.
    const first = line.indexOf(",");
    const second = line.indexOf(",", first + 1);
    const third = line.indexOf(",", second + 1);
    if (first < 0 || second < 0 || third < 0) {
      throw new SymFormatError(`line ${lineNo}: expected 4 comma-separated fields`);
    }
    const labelId = parseId(line.slice(0, first), lineNo);
    const wireId = parseId(line.slice(first + 1, second), lineNo);
    const componentId = parseId(line.slice(second + 1, third), lineNo);
    const name = line.slice(third + 1).trim();

    if (labelId < 0 || componentId < 0 || wireId < -1 || name === "") {
      throw new SymFormatError(`line ${lineNo}: invalid field value`);
    }
    if (seenLabels.has(labelId)) {
      throw new SymFormatError(`line ${lineNo}: duplicate label id ${labelId}`);
    }
    seenLabels.add(labelId);
    entries.push({ labelId, wireId: wireId === -1 ? null : wireId, componentId, name });
  }
  return entries;
}

/**
 * Throw SymFormatError unless `entries` describe the wires of `r1cs`.
 *
 * The r1cs wire2label section is the ground truth. A .sym that disagrees with
 * it (for example one left over from an earlier compile) would attribute
 * constraints to the wrong components.
 */
export function checkSymMatchesR1cs(r1cs: R1cs, entries: readonly SymEntry[]): void {
  const { nLabels, nWires } = r1cs.header;
  const named = new Uint8Array(nWires);
  for (const entry of entries) {
    if (entry.labelId >= nLabels) {
      throw new SymFormatError(`${entry.name}: label ${entry.labelId} >= nLabels (${nLabels})`);
    }
    if (entry.wireId === null) continue;
    if (entry.wireId >= nWires) {
      throw new SymFormatError(`${entry.name}: wire ${entry.wireId} >= nWires (${nWires})`);
    }
    const expected = r1cs.labelOf(entry.wireId);
    if (expected !== entry.labelId) {
      throw new SymFormatError(
        `${entry.name}: wire ${entry.wireId} has label ${expected} in r1cs, ${entry.labelId} in .sym`,
      );
    }
    named[entry.wireId] = 1;
  }
  const unnamed: number[] = [];
  for (let w = 1; w < nWires; w++) if (named[w] === 0) unnamed.push(w);
  if (unnamed.length > 0) {
    const shown = unnamed.slice(0, 10).join(", ");
    const more = unnamed.length > 10 ? ` and ${unnamed.length - 10} more` : "";
    throw new SymFormatError(`wires without a name: ${shown}${more}`);
  }
}
