/** Aggregates per-constraint owners into a component tree with self/cumulative counts. */
import { ROOT, parentPath, type ComponentIndex } from "../attribute/index.js";
import { InvariantError } from "../errors.js";
import type { R1cs } from "../r1cs/index.js";

export interface ComponentNode {
  path: string;
  /** "main" has depth 0. */
  depth: number;
  /** .sym componentId of the instance; null for a path that is only a prefix, not an instance. */
  templateId: number | null;
  /** Constraints attributed to this component itself. */
  self: number;
  selfNonLinear: number;
  /** self plus every descendant's self. */
  cumulative: number;
  cumulativeNonLinear: number;
  /** Sorted by cumulative (descending), then path. */
  children: ComponentNode[];
}

function newNode(path: string, depth: number, templateId: number | null): ComponentNode {
  return { path, depth, templateId, self: 0, selfNonLinear: 0, cumulative: 0, cumulativeNonLinear: 0, children: [] };
}

function fold(node: ComponentNode): void {
  node.cumulative = node.self;
  node.cumulativeNonLinear = node.selfNonLinear;
  for (const child of node.children) {
    fold(child);
    node.cumulative += child.cumulative;
    node.cumulativeNonLinear += child.cumulativeNonLinear;
  }
  node.children.sort((a, b) => b.cumulative - a.cumulative || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Build the component tree. Every instance appears, including ones whose
 * constraints were optimized away (they show 0). Throws InvariantError if the
 * per-component counts do not add up to the circuit's total.
 */
export function buildTree(r1cs: R1cs, index: ComponentIndex, owners: readonly string[]): ComponentNode {
  const { nConstraints } = r1cs.header;
  if (owners.length !== nConstraints) {
    throw new InvariantError(`attribution covers ${owners.length} of ${nConstraints} constraints`);
  }

  const root = newNode(ROOT, 0, index.instances.get(ROOT)?.templateId ?? null);
  const nodes = new Map<string, ComponentNode>([[ROOT, root]]);
  const ensure = (path: string): ComponentNode => {
    const known = nodes.get(path);
    if (known !== undefined) return known;
    const parent = ensure(parentPath(path));
    const node = newNode(path, parent.depth + 1, index.instances.get(path)?.templateId ?? null);
    nodes.set(path, node);
    parent.children.push(node);
    return node;
  };

  for (const path of index.instances.keys()) ensure(path);
  for (let i = 0; i < nConstraints; i++) {
    const node = ensure(owners[i]!);
    node.self++;
    if (!r1cs.isLinear(i)) node.selfNonLinear++;
  }
  fold(root);

  if (root.cumulative !== nConstraints) {
    throw new InvariantError(`component counts add up to ${root.cumulative}, expected ${nConstraints}`);
  }
  return root;
}
