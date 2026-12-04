# How constraints are attributed to components

An `.r1cs` file is a flat list of constraints `A * B = C` over numbered wires. It carries no source information. circom-lens infers which component each constraint belongs to from the signal names in the `.sym` file. This is a **heuristic**, and every result says so (`"attribution": "heuristic"`).

## 1. From signal names to component instances

Each `.sym` line is `labelId,wireId,componentId,name`, for example `12,12,0,main.sq[0].m.c`.

- The **instance path** of a signal is normally its name without the last segment. For `main.sq[0].m.c` that is `main.sq[0].m`.
- `componentId` is **not** an instance id. It identifies a *template instantiation*, meaning a template together with its parameters:
  - `main.sq[0].m` and `main.sq[1].m` share id 0.
  - `Bits(2)` has the same id at `main.b2` and at `main.w.inner`, while `Bits(3)` has a different one.

  circom-lens reports it as `templateId` and will use it for grouping by template.
- **Bus fields** (circom ≥ 2.2) add segments that are not components: in `main.pt.x`, the part `pt` is a bus. A bus field carries the template id of the component that declares it, so:
  1. Every path that can hold signals gets a template id. For a candidate (the parent of a signal name), that is the id from `.sym`. For a prefix with no direct signals (a component whose signals are all buses, or a `main` with only buses), it is the **largest template id beneath it**. circom 2.2.3 numbers template instantiations in post-order, a template after every template it uses, so that is the component's own id.
  2. A path belongs to its **shallowest proper prefix with the same template id**:
     - `main.pt` → `main`.
     - `main.ob.p` and `main.ob.q` → `main.ob`, for a template whose signals are all buses.

     A real subcomponent has its own template id, because a template cannot contain itself with the same parameters, so it stays a separate instance. This holds even inside a bus-only template, or under a `main` that has only buses.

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

- **A component with no signals at all,** not even buses, such as a wrapper that only holds subcomponents, takes the largest template id beneath it. Its child with that id is then folded into it: the child's constraints are reported under the wrapper, with the child's template id. Such wrappers cannot take inputs or produce outputs, so we have not seen them in practice.
- **Rule 1 relies on circom's post-order numbering of template ids,** observed in circom 2.2.3. The `busmain` and `busonly` fixtures will catch a change in a future circom.
- **Template names** are not in `.sym`; only `templateId` is. They are recovered from the source; see the next section.

## Template names

A `.sym` `templateId` names a template *instantiation*: a template plus its parameters. `Pick(1)` and `Pick(2)` get different ids, while `Mul()` keeps one id everywhere. Names come from the source scanner (`packages/core/src/source`), resolved per instance path from the top down:

1. `main` takes the template of `component main ... = T(...)`.
2. For a child segment, drop its `[...]` indices to get the variable name, and look it up in the parent's template:
   - If the variable was assigned exactly one template, that is the name.
   - If it was assigned several (for example in `if`/`else` branches), the name is unknown.
3. A segment that is not a declared variable but matches `<Template>_<line>_<offset>` is an anonymous component (`y <== Mul()(a, b)`), named by its prefix.
4. A child of an unnamed parent is unnamed.
5. An id takes the name its named instances agree on. If they disagree, the id is unnamed and the conflict is reported in `templateNameIssues`.

An unnamed id is labeled `template#<id>`. A name is unknown rather than wrong whenever the scanner is unsure.

**Grouping.** `templateBreakdown` groups the tree by id. `groupTemplates(analysis, "name")` merges ids with the same name; diff uses it, because ids are not stable between compiles.
- `self` sums over every instance, so group `self` counts add up to the total; otherwise `InvariantError` is thrown.
- `cumulative` sums only over instances with no ancestor in the same group, so a template nested in itself is counted once. Groups overlap: a parent template's cumulative includes its children's, so the percentages add up to more than 100.
- The summary's "heaviest" group skips the group that holds `main`, which always holds 100%.
