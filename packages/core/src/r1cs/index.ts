/**
 * Reader for the iden3 binary R1CS format (.r1cs files produced by circom).
 * Spec: https://github.com/iden3/r1csfile/blob/master/doc/r1cs_bin_format.md
 *
 * Each constraint is A(z) * B(z) = C(z) over the prime field in the header.
 * Cost analysis only needs to know which wires each linear combination touches,
 * so coefficients are bounds-checked and skipped, never decoded: decoding them
 * into bigints would dominate time and memory on circuits with millions of
 * constraints.
 */
import { R1csFormatError } from "../errors.js";

export interface R1csHeader {
  /** Bytes per field element. */
  fieldSize: number;
  prime: bigint;
  nWires: number;
  nPubOut: number;
  nPubIn: number;
  nPrvIn: number;
  nLabels: number;
  nConstraints: number;
}

export type LcName = "a" | "b" | "c";

export interface R1cs {
  readonly header: R1csHeader;
  /** Wire ids of one linear combination, in file order. A view into shared storage: do not mutate. */
  wires(constraint: number, lc: LcName): Uint32Array;
  /** True when A or B is empty or touches only wire 0 (the constant one). */
  isLinear(constraint: number): boolean;
  /** Label id of a wire (from the wire2label section). */
  labelOf(wire: number): number;
}

const MAGIC = [0x72, 0x31, 0x63, 0x73]; // "r1cs"
const SUPPORTED_VERSION = 1;
const SECTION_HEADER = 1;
const SECTION_CONSTRAINTS = 2;
const SECTION_WIRE2LABEL = 3;
// Other types (4/5: PLONK custom gates) and unknown ones are skipped, as the spec requires.
const REQUIRED_SECTIONS = [SECTION_HEADER, SECTION_CONSTRAINTS, SECTION_WIRE2LABEL];

const LC_INDEX: Record<LcName, number> = { a: 0, b: 1, c: 2 };

/** Bounds-checked little-endian reader over [start, end) of a byte buffer. */
class Cursor {
  private readonly view: DataView;
  pos: number;

  constructor(
    private readonly bytes: Uint8Array,
    start = 0,
    readonly end = bytes.length,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = start;
  }

  private need(n: number): void {
    if (this.pos + n > this.end) {
      throw new R1csFormatError(
        `unexpected end of data at offset ${this.pos}: need ${n} bytes, ${this.end - this.pos} left`,
      );
    }
  }

  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }

  take(n: number): Uint8Array {
    this.need(n);
    this.pos += n;
    return this.bytes.subarray(this.pos - n, this.pos);
  }

  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  u64(): number {
    this.need(8);
    const v = this.view.getBigUint64(this.pos, true);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new R1csFormatError(`64-bit value ${v} at offset ${this.pos} is too large`);
    }
    this.pos += 8;
    return Number(v);
  }

  field(size: number): bigint {
    const b = this.take(size);
    let v = 0n;
    for (let i = size - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!);
    return v;
  }
}

type SectionTable = Map<number, { offset: number; size: number }>;

function readSectionTable(cur: Cursor): SectionTable {
  const magic = cur.take(4);
  if (!MAGIC.every((byte, i) => magic[i] === byte)) {
    throw new R1csFormatError(`bad magic ${Buffer.from(magic).toString("hex")}, expected "r1cs"`);
  }
  const version = cur.u32();
  if (version !== SUPPORTED_VERSION) {
    throw new R1csFormatError(`unsupported R1CS version ${version}`);
  }
  const nSections = cur.u32();
  const table: SectionTable = new Map();
  for (let i = 0; i < nSections; i++) {
    const type = cur.u32();
    const size = cur.u64();
    const offset = cur.pos;
    cur.skip(size); // also detects a truncated file
    if (table.has(type)) throw new R1csFormatError(`duplicate section type ${type}`);
    table.set(type, { offset, size });
  }
  if (cur.pos !== cur.end) {
    throw new R1csFormatError(`${cur.end - cur.pos} trailing bytes after last section`);
  }
  for (const type of REQUIRED_SECTIONS) {
    if (!table.has(type)) throw new R1csFormatError(`missing required section type ${type}`);
  }
  return table;
}

function sectionCursor(bytes: Uint8Array, table: SectionTable, type: number): Cursor {
  const { offset, size } = table.get(type)!;
  return new Cursor(bytes, offset, offset + size);
}

/** A size field that disagrees with the content means the file is not what it claims to be. */
function expectConsumed(cur: Cursor, name: string): void {
  if (cur.pos !== cur.end) {
    throw new R1csFormatError(`${name} section has ${cur.end - cur.pos} unread bytes; size field disagrees with content`);
  }
}

function parseHeader(cur: Cursor): R1csHeader {
  const fieldSize = cur.u32();
  if (fieldSize === 0 || fieldSize % 8 !== 0) {
    throw new R1csFormatError(`field size ${fieldSize} is not a positive multiple of 8`);
  }
  const header: R1csHeader = {
    fieldSize,
    prime: cur.field(fieldSize),
    nWires: cur.u32(),
    nPubOut: cur.u32(),
    nPubIn: cur.u32(),
    nPrvIn: cur.u32(),
    nLabels: cur.u64(),
    nConstraints: cur.u32(),
  };
  expectConsumed(cur, "header");
  if (header.prime < 2n) throw new R1csFormatError(`invalid prime ${header.prime}`);
  // Wire 0 (the constant one) plus the public signals must fit in the wire count.
  // Private inputs are not counted: circom's --O1/--O2 can substitute one away,
  // leaving nPrvIn larger than the private-input wires actually present.
  if (1 + header.nPubOut + header.nPubIn > header.nWires) {
    throw new R1csFormatError("input/output counts exceed number of wires");
  }
  return header;
}

interface ConstraintStore {
  /** Wire ids of every linear combination, back to back. */
  wires: Uint32Array;
  /** LC k (= 3 * constraint + 0/1/2) spans wires[offsets[k] .. offsets[k + 1]). */
  offsets: Uint32Array;
}

function parseConstraints(cur: Cursor, header: R1csHeader): ConstraintStore {
  const nLcs = 3 * header.nConstraints;
  const offsets = new Uint32Array(nLcs + 1);
  // Every term takes 4 + fieldSize bytes inside the section, so this bounds the
  // term count even for hostile input (the cursor stops at the section end).
  const wires = new Uint32Array(Math.floor((cur.end - cur.pos) / (4 + header.fieldSize)));
  let t = 0;
  for (let k = 0; k < nLcs; k++) {
    offsets[k] = t;
    const nTerms = cur.u32();
    for (let j = 0; j < nTerms; j++) {
      const wire = cur.u32();
      if (wire >= header.nWires) {
        throw new R1csFormatError(`wire id ${wire} out of range (nWires=${header.nWires})`);
      }
      cur.skip(header.fieldSize); // coefficient
      wires[t++] = wire;
    }
  }
  offsets[nLcs] = t;
  expectConsumed(cur, "constraints");
  return { wires: wires.subarray(0, t), offsets };
}

function parseWire2Label(cur: Cursor, header: R1csHeader): Float64Array {
  const labels = new Float64Array(header.nWires);
  for (let w = 0; w < header.nWires; w++) labels[w] = cur.u64();
  expectConsumed(cur, "wire2label");
  if (labels[0] !== 0) throw new R1csFormatError(`wire 0 must map to label 0, got ${labels[0]}`);
  return labels;
}

class ParsedR1cs implements R1cs {
  constructor(
    readonly header: R1csHeader,
    private readonly store: ConstraintStore,
    private readonly labels: Float64Array,
  ) {}

  wires(constraint: number, lc: LcName): Uint32Array {
    this.checkConstraint(constraint);
    const k = 3 * constraint + LC_INDEX[lc];
    return this.store.wires.subarray(this.store.offsets[k], this.store.offsets[k + 1]);
  }

  isLinear(constraint: number): boolean {
    return this.constantOnly(constraint, "a") || this.constantOnly(constraint, "b");
  }

  labelOf(wire: number): number {
    if (!Number.isInteger(wire) || wire < 0 || wire >= this.header.nWires) {
      throw new RangeError(`wire ${wire} out of range (nWires=${this.header.nWires})`);
    }
    return this.labels[wire]!;
  }

  private constantOnly(constraint: number, lc: LcName): boolean {
    return this.wires(constraint, lc).every((w) => w === 0);
  }

  private checkConstraint(i: number): void {
    if (!Number.isInteger(i) || i < 0 || i >= this.header.nConstraints) {
      throw new RangeError(`constraint ${i} out of range (nConstraints=${this.header.nConstraints})`);
    }
  }
}

/** Parse the bytes of a binary .r1cs file. Throws R1csFormatError on malformed input. */
export function parseR1cs(bytes: Uint8Array): R1cs {
  const table = readSectionTable(new Cursor(bytes));
  // The header comes first because the other sections depend on its sizes,
  // whatever order the sections appear in.
  const header = parseHeader(sectionCursor(bytes, table, SECTION_HEADER));
  const store = parseConstraints(sectionCursor(bytes, table, SECTION_CONSTRAINTS), header);
  const labels = parseWire2Label(sectionCursor(bytes, table, SECTION_WIRE2LABEL), header);
  return new ParsedR1cs(header, store, labels);
}
