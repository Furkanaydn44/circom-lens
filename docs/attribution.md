# How constraints are attributed to components

An `.r1cs` file is a flat list of constraints `A * B = C` over numbered wires. It carries no source information. circom-lens infers which component each constraint belongs to from the signal names in the `.sym` file. This is a **heuristic**, and every result says so (`"attribution": "heuristic"`).

## 1. From signal names to component instances

Each `.sym` line is `labelId,wireId,componentId,name`, for example `12,12,0,main.sq[0].m.c`.

- The **instance path** of a signal is normally its name without the last segment. For `main.sq[0].m.c` that is `main.sq[0].m`.
- `componentId` is **not** an instance id. It identifies a *template instantiation*, meaning a template together with its parameters:
  - `main.sq[0].m` and `main.sq[1].m` share id 0.
  - `Bits(2)` has the same id at `main.b2` and at `main.w.inner`, while `Bits(3)` has a different one.

  circom-lens reports it as `templateId` and will use it for grouping by template.
- **Bus fields** (circom ≥ 2.2) add segments that are not components. In `main.pt.x`, the part `pt` is a bus. Two rules fold these back into their owner, applied until nothing changes:
  1. *Bus inside an instance.* Suppose candidate `C` has a proper prefix `D` that is also a candidate, and both come from the same `componentId`. Then `C` belongs to `D`. Example: `main.pt` → `main`, because `main.out` and `main.pt.x` come from the same template.
  2. *Bus-only template.* If the parent of candidate `C` is not a candidate itself, `C` is a bus of that parent. Example: `main.ob.p` and `main.ob.q` → `main.ob`, for a template whose signals are all buses.

## 2. From wires to constraints

A constraint belongs to the **deepest component that owns all of its wires**: the longest common prefix of the owner paths of every wire in A, B and C. Wire 0 is the constant one and is ignored.

- `c <== a * b` inside `main.m` touches only `main.m`'s wires, so it belongs to `main.m`.
- `m.a <== x` touches `main.x` and `main.m.a`, so it belongs to `main`: the parent that wires the two together.
- A constraint with no named wires belongs to `main`.

Each constraint goes to exactly one component. The tree therefore adds up: the sum of every component's `self` count equals the circuit's total, and the tool fails loudly if it does not.

## 3. Optimization blurs attribution

- At `--O1` and `--O2`, circom substitutes and removes signals. A multiplication inside a subcomponent can end up expressed in its parent's wires, and is then attributed to the parent. Example: at `--O1`, `nested.circom`'s `x * y = m.c` moves from `main.m` to `main`, and `main.m` shows 0 constraints.
- **`--O0` gives the most faithful per-component numbers.** `--O1` (the default) matches what most projects actually ship.
- Signals eliminated by the optimizer (`wireId = -1`) still define their component, so a component whose constraints were optimized away still appears, with 0.

## Known limitations

- **A component with no signals of its own,** such as a wrapper that holds only subcomponents, is not a candidate path. Rule 2 then folds its children into it, so their constraints are reported under the wrapper's path. circomlib templates always declare signals, so we have not seen this in practice.
- **Template names** are not in `.sym`; only `templateId` is. Recovering names requires reading the `.circom` source (planned).
