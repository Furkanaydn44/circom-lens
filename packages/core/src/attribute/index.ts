/**
 * Constraint -> component attribution. The .r1cs file carries no source
 * information, so ownership is inferred from .sym signal names; the rules are
 * documented in docs/attribution.md and are heuristic by design.
 */
import type { R1cs } from "../r1cs/index.js";
import type { SymEntry } from "../sym/index.js";

/** The instance path of circom's main component. */
export const ROOT = "main";

export interface ComponentIndex {
  /** Instance path -> template instantiation id (.sym componentId). */
  instances: ReadonlyMap<string, { templateId: number }>;
  /** Owning instance of a wire; undefined for wire 0 and for wires .sym does not name. */
  ownerOfWire(wire: number): string | undefined;
}

/** "main.sq[0].in" -> ["main", "sq[0]", "in"]. Array indices are numeric, so they never contain dots. */
export function splitPath(name: string): string[] {
  return name.split(".");
}

/** Path of the enclosing component; ROOT for single-segment paths. */
export function parentPath(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? ROOT : path.slice(0, dot);
}

/** Proper prefixes of `path`, nearest first: "a.b.c" -> ["a.b", "a"]. */
function properPrefixes(path: string): string[] {
  const out: string[] = [];
  for (let dot = path.lastIndexOf("."); dot > 0; dot = path.lastIndexOf(".", dot - 1)) {
    out.push(path.slice(0, dot));
  }
  return out;
}

/**
 * Map every distinct candidate path to its instance path.
 *
 * .sym componentId identifies a template instantiation, not an instance, and
 * bus fields add path segments that are not components. Two rules undo that:
 *   1. Bus inside an instance: a candidate with a proper prefix that is a
 *      candidate of the same template id belongs to that prefix
 *      (main.pt -> main, when main.pt.x and main.out both come from main's template).
 *   2. Bus-only template: a candidate whose parent is not a candidate is a bus
 *      of its parent (main.ob.p -> main.ob).
 * Repeated until nothing changes; every step shortens a path, so it terminates.
 */
function resolveInstances(candidates: ReadonlyMap<string, number>): Map<string, string> {
  const resolved = new Map<string, string>([...candidates.keys()].map((p) => [p, p]));
  for (;;) {
    const current = new Map<string, number>();
    for (const [original, path] of resolved) current.set(path, candidates.get(original)!);

    const step = new Map<string, string>();
    for (const [path, templateId] of current) {
      const busOwner = properPrefixes(path).find((p) => current.get(p) === templateId);
      if (busOwner !== undefined) step.set(path, busOwner);
      else if (path !== ROOT && path.includes(".") && !current.has(parentPath(path))) {
        step.set(path, parentPath(path));
      }
    }
    if (step.size === 0) return resolved;
    for (const [original, path] of resolved) resolved.set(original, step.get(path) ?? path);
  }
}

/** Build the instance index from .sym entries. */
export function buildComponentIndex(entries: readonly SymEntry[]): ComponentIndex {
  const candidates = new Map<string, number>();
  for (const e of entries) {
    const path = parentPath(e.name);
    if (!candidates.has(path)) candidates.set(path, e.componentId);
  }
  const resolved = resolveInstances(candidates);

  const instances = new Map<string, { templateId: number }>();
  for (const [candidate, path] of resolved) {
    if (!instances.has(path)) instances.set(path, { templateId: candidates.get(candidate)! });
  }
  const sorted = new Map([...instances].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

  const owners: Array<string | undefined> = [];
  for (const e of entries) {
    if (e.wireId !== null) owners[e.wireId] = resolved.get(parentPath(e.name));
  }
  return {
    instances: sorted,
    ownerOfWire: (wire) => (wire === 0 ? undefined : owners[wire]),
  };
}

/** Interned component paths with parent links, for cheap lowest-common-ancestor queries. */
class PathTree {
  private readonly ids = new Map<string, number>();
  readonly paths: string[] = [];
  private readonly parent: number[] = [];
  private readonly depth: number[] = [];

  constructor() {
    this.intern(ROOT);
  }

  intern(path: string): number {
    const known = this.ids.get(path);
    if (known !== undefined) return known;
    const parent = path === ROOT ? -1 : this.intern(parentPath(path));
    const id = this.paths.length;
    this.ids.set(path, id);
    this.paths.push(path);
    this.parent.push(parent);
    this.depth.push(parent < 0 ? 0 : this.depth[parent]! + 1);
    return id;
  }

  lca(a: number, b: number): number {
    while (this.depth[a]! > this.depth[b]!) a = this.parent[a]!;
    while (this.depth[b]! > this.depth[a]!) b = this.parent[b]!;
    while (a !== b) {
      a = this.parent[a]!;
      b = this.parent[b]!;
    }
    return a;
  }
}

/**
 * Owner instance path of every constraint: the deepest component that owns all
 * of its named wires (wire 0 is ignored). A constraint linking a parent's signal
 * to a child's therefore belongs to the parent that wires them together.
 */
export function attributeConstraints(r1cs: R1cs, index: ComponentIndex): string[] {
  const tree = new PathTree();
  const wireNode = new Int32Array(r1cs.header.nWires).fill(-1);
  for (let w = 1; w < r1cs.header.nWires; w++) {
    const owner = index.ownerOfWire(w);
    if (owner !== undefined) wireNode[w] = tree.intern(owner);
  }

  const owners: string[] = new Array(r1cs.header.nConstraints);
  for (let i = 0; i < r1cs.header.nConstraints; i++) {
    let node = -1;
    for (const lc of ["a", "b", "c"] as const) {
      for (const w of r1cs.wires(i, lc)) {
        const n = wireNode[w]!;
        if (n >= 0) node = node < 0 ? n : tree.lca(node, n);
      }
    }
    owners[i] = node < 0 ? ROOT : tree.paths[node]!;
  }
  return owners;
}
