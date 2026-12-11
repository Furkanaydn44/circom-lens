// Parses real circom 2.2.3 output (committed fixtures, see fixtures/circom/regenerate.sh)
// and cross-checks against snarkjs, an independent reader of the same format.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import { parseR1cs, type R1cs } from "../src/index.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "circom");

async function load(name: string): Promise<R1cs> {
  return parseR1cs(await readFile(join(FIXTURES, `${name}.r1cs`)));
}

/** Wire ids of every LC, sorted, as [[A, B, C], ...]. */
function wireSets(r1cs: R1cs): number[][][] {
  return Array.from({ length: r1cs.header.nConstraints }, (_, i) =>
    (["a", "b", "c"] as const).map((lc) => Array.from(r1cs.wires(i, lc)).sort((x, y) => x - y)),
  );
}

function linearCount(r1cs: R1cs): number {
  let n = 0;
  for (let i = 0; i < r1cs.header.nConstraints; i++) if (r1cs.isLinear(i)) n++;
  return n;
}

// Expected values were taken from `snarkjs r1cs export json` (snarkjs 0.7.6).
const GOLDEN = {
  "multiplier.O0": { nWires: 4, nPubOut: 1, nPubIn: 0, nPrvIn: 2, nLabels: 4, linear: 0, wires: [[[2], [3], [1]]] },
  "multiplier.O1": { nWires: 4, nPubOut: 1, nPubIn: 0, nPrvIn: 2, nLabels: 4, linear: 0, wires: [[[2], [3], [1]]] },
  "nested.O0": {
    nWires: 8,
    nPubOut: 1,
    nPubIn: 1,
    nPrvIn: 1,
    nLabels: 8,
    linear: 3,
    wires: [
      [[], [], [2, 6]],
      [[], [], [3, 7]],
      [[], [], [0, 1, 4]],
      [[6], [7], [5]],
    ],
  },
  "nested.O1": {
    nWires: 6,
    nPubOut: 1,
    nPubIn: 1,
    nPrvIn: 1,
    nLabels: 8,
    linear: 1,
    wires: [
      [[2], [3], [5]],
      [[], [], [0, 1, 4]],
    ],
  },
} as const;

describe("parseR1cs on circom output", () => {
  test.each(Object.entries(GOLDEN))("%s", async (name, g) => {
    const r1cs = await load(name);
    expect(r1cs.header).toMatchObject({
      fieldSize: 32,
      nWires: g.nWires,
      nPubOut: g.nPubOut,
      nPubIn: g.nPubIn,
      nPrvIn: g.nPrvIn,
      nLabels: g.nLabels,
      nConstraints: g.wires.length,
    });
    expect(wireSets(r1cs)).toEqual(g.wires);
    expect(linearCount(r1cs)).toBe(g.linear);
  });
});

const exec = promisify(execFile);
const hasSnarkjs = await exec("snarkjs", ["--version"]).then(
  () => true,
  // snarkjs prints its usage and exits non-zero for --version; ENOENT means absent.
  (err: NodeJS.ErrnoException) => err.code !== "ENOENT",
);

interface SnarkjsR1cs {
  n8: number;
  prime: string;
  nVars: number;
  nOutputs: number;
  nPubInputs: number;
  nPrvInputs: number;
  nLabels: number;
  nConstraints: number;
  constraints: Array<[Record<string, string>, Record<string, string>, Record<string, string>]>;
  map: number[];
}

describe.skipIf(!hasSnarkjs)("parseR1cs agrees with snarkjs", () => {
  test.each(Object.keys(GOLDEN))("%s", async (name) => {
    const dir = await mkdtemp(join(tmpdir(), "circom-lens-"));
    try {
      const out = join(dir, "r1cs.json");
      await exec("snarkjs", ["r1cs", "export", "json", join(FIXTURES, `${name}.r1cs`), out]);
      const theirs = JSON.parse(await readFile(out, "utf8")) as SnarkjsR1cs;
      const ours = await load(name);

      expect(ours.header).toEqual({
        fieldSize: theirs.n8,
        prime: BigInt(theirs.prime),
        nWires: theirs.nVars,
        nPubOut: theirs.nOutputs,
        nPubIn: theirs.nPubInputs,
        nPrvIn: theirs.nPrvInputs,
        nLabels: theirs.nLabels,
        nConstraints: theirs.nConstraints,
      });
      expect(wireSets(ours)).toEqual(
        theirs.constraints.map((con) =>
          con.map((lc) =>
            Object.keys(lc)
              .map(Number)
              .sort((x, y) => x - y),
          ),
        ),
      );
      expect(Array.from({ length: ours.header.nWires }, (_, w) => ours.labelOf(w))).toEqual(theirs.map);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
