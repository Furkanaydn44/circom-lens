// Builds small binary .r1cs files by hand, so parser tests do not need circom.
// Layout follows the iden3 spec: https://github.com/iden3/r1csfile/blob/master/doc/r1cs_bin_format.md

export const FS = 32;
export const BN254_PRIME =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** [(wireId, coefficient), ...] */
export type Terms = ReadonlyArray<readonly [number, bigint]>;

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function u32(value: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value, true);
  return b;
}

export function u64(value: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(value), true);
  return b;
}

export function fe(value: bigint, fs: number = FS): Uint8Array {
  const b = new Uint8Array(fs);
  let v = value;
  for (let i = 0; i < fs; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
}

export function lc(terms: Terms, fs: number = FS): Uint8Array {
  return concat(u32(terms.length), ...terms.flatMap(([w, c]) => [u32(w), fe(c, fs)]));
}

export function section(kind: number, body: Uint8Array, size?: number): Uint8Array {
  return concat(u32(kind), u64(size ?? body.length), body);
}

export function r1csFile(
  sections: Uint8Array[],
  opts: { magic?: string; version?: number } = {},
): Uint8Array {
  const magic = new TextEncoder().encode(opts.magic ?? "r1cs");
  return concat(magic, u32(opts.version ?? 1), u32(sections.length), ...sections);
}

export interface HeaderOpts {
  fieldSize?: number;
  prime?: bigint;
  nWires?: number;
  nPubOut?: number;
  nPubIn?: number;
  nPrvIn?: number;
  nLabels?: number;
  nConstraints?: number;
}

export function headerBody(o: HeaderOpts = {}): Uint8Array {
  const fs = o.fieldSize ?? FS;
  const nWires = o.nWires ?? 3;
  return concat(
    u32(fs),
    fe(o.prime ?? BN254_PRIME, fs === 0 ? FS : fs),
    u32(nWires),
    u32(o.nPubOut ?? 1),
    u32(o.nPubIn ?? 0),
    u32(o.nPrvIn ?? 1),
    u64(o.nLabels ?? nWires),
    u32(o.nConstraints ?? 1),
  );
}

export function labels(...ids: number[]): Uint8Array {
  return concat(...ids.map((id) => u64(id)));
}

export function identityLabels(nWires: number): Uint8Array {
  return labels(...Array.from({ length: nWires }, (_, i) => i));
}

export type ConstraintTerms = readonly [Terms, Terms, Terms];

/** A complete, valid file from (A, B, C) term lists. */
export function buildR1cs(
  constraints: ConstraintTerms[],
  o: Omit<HeaderOpts, "nConstraints"> & { nWires: number },
): Uint8Array {
  const body = concat(...constraints.map(([a, b, c]) => concat(lc(a), lc(b), lc(c))));
  return r1csFile([
    section(1, headerBody({ nPubOut: 0, nPrvIn: 0, ...o, nConstraints: constraints.length })),
    section(2, body),
    section(3, identityLabels(o.nWires)),
  ]);
}
