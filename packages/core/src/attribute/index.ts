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
 * Template id of every path that can hold signals: the candidates (parents of
 * signal names) plus each of their prefixes that holds none directly.
 *
 * A prefix with no direct signals is a component whose signals are all buses
 * (main.ob, whose signals are main.ob.p.x ...), or a main that has only buses.
 * It gets the largest template id beneath it: circom 2.2.3 numbers template
 * instantiations in post-order (a template after every template it uses), so
 * that is the component's own id, carried by its bus fields.
 */
function templateIds(candidates: ReadonlyMap<string, number>): Map<string, number> {
  const ids = new Map(candidates);
  const implied = new Map<string, number>();
  for (const [path, id] of candidates) {
    for (const prefix of properPrefixes(path)) {
      if (!candidates.has(prefix)) implied.set(prefix, Math.max(implied.get(prefix) ?? id, id));
    }
  }
  if (!candidates.has(ROOT) && !implied.has(ROOT) && candidates.size > 0) {
    implied.set(ROOT, Math.max(...candidates.values()));
  }
  for (const [path, id] of implied) ids.set(path, id);
  return ids;
}

/**
 * Instance path of every path in `ids`. Bus fields add path segments that are
 * not components, but they carry their owner's template id, so a path belongs
 * to its shallowest proper prefix with the same template id (main.pt -> main,
 * main.ob.p -> main.ob). A real subcomponent has its own template id (a
 * template cannot contain itself with the same parameters), so it stays.
 */
function resolveInstances(ids: ReadonlyMap<string, number>): Map<string, string> {
  const resolved = new Map<string, string>();
  for (const [path, id] of ids) {
    const owners = properPrefixes(path).filter((p) => ids.get(p) === id);
    resolved.set(path, owners.at(-1) ?? path);
  }
  return resolved;
}

/** Build the instance index from .sym entries. */
export function buildComponentIndex(entries: readonly SymEntry[]): ComponentIndex {
  const candidates = new Map<string, number>();
  for (const e of entries) {
    const path = parentPath(e.name);
    if (!candidates.has(path)) candidates.set(path, e.componentId);
  }
  const ids = templateIds(candidates);
  const resolved = resolveInstances(ids);

  const instances = new Map<string, { templateId: number }>();
  for (const [path, instance] of resolved) {
    if (path === instance) instances.set(path, { templateId: ids.get(path)! });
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
