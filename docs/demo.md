# Demo GIF storyboard

The README opens with a ~15-second GIF of an agent optimizing a circuit with circom-lens. This page is the script for recording it.

## Setup (once)

```bash
cd /path/to/circom-lens && npm install && npm run build && npm --prefix examples install --ignore-scripts
```

A clean copy of the mixer, so the agent's edit can be diffed against `HEAD`. circomlib is copied next to the circuits and committed, so `include "circomlib/…"` resolves without include dirs, in the working copy and at `HEAD`:

```bash
mkdir -p ~/mixer-demo && cp examples/mixer/common.circom examples/mixer/withdraw-mimc.circom ~/mixer-demo/ && cp -r examples/node_modules/circomlib ~/mixer-demo/ && cd ~/mixer-demo && git init -q && git add -A && git commit -qm "mixer with MiMC"
```

```bash
claude mcp add circom-lens -e CIRCOM_LENS_ROOT="$PWD" -- node /path/to/circom-lens/packages/mcp/dist/main.js
```

Terminal: 100×30, font size 16, a dark theme. Hide the shell prompt's path if it is long.

## Shots

1. **0–3 s:** in `~/mixer-demo`, start `claude` and type `/mcp__circom-lens__optimize-circuit withdraw-mimc.circom`.
2. **3–7 s:** the agent calls `constraint_breakdown`; the result shows `MiMCFeistel` at 99.9% of 28421 non-linear constraints.
3. **7–11 s:** the agent replaces `MiMCSponge` with `Poseidon` in `HashOne` and `HashPair` (the same change as `examples/mixer/withdraw-poseidon.circom`).
4. **11–15 s:** the agent calls `diff_circuits` with `git_ref: "HEAD"`: `non-linear 28421 → 5360 (−81.1%)`. Hold the last frame for 2 seconds.

Speed up the agent's thinking pauses in editing; keep the tool results readable.

## Recording

Any screen recorder that exports GIF works (for example [VHS](https://github.com/charmbracelet/vhs) or Peek). Keep the GIF under 5 MB and save it as `docs/demo.gif`, then replace the `<!-- demo.gif … -->` comment at the top of the README with `![circom-lens demo](docs/demo.gif)`.
