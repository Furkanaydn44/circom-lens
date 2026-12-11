# Demo GIFs

## CLI demo (scripted)

The README opens with `docs/demo.gif`, a ~16-second terminal recording of `circom-lens breakdown` and `circom-lens diff` on the mixer example. It is generated, not hand-recorded, so it can be rebuilt whenever the output changes. `scripts/demo/make-demo.mjs` runs the local CLI build and writes `docs/demo.cast` (asciicast v2); [agg](https://github.com/asciinema/agg) renders it:

```bash
npm run build && npm --prefix examples install --ignore-scripts
```

```bash
node scripts/demo/make-demo.mjs && agg --theme github-dark --font-size 15 --last-frame-duration 4 docs/demo.cast docs/demo.gif
```

## Agent demo (storyboard)

A second, ~15-second GIF of an agent optimizing a circuit with circom-lens over MCP. This section is the script for recording it by hand.

### Setup (once)

```bash
cd /path/to/circom-lens && npm install && npm run build && npm --prefix examples install --ignore-scripts
```

A clean copy of the mixer, so the agent's edit can be diffed against `HEAD`. circomlib is copied next to the circuits and committed, so `include "circomlib/…"` resolves without include dirs, in the working copy and at `HEAD`:

```bash
mkdir -p ~/mixer-demo && cp examples/mixer/common.circom examples/mixer/withdraw-mimc.circom ~/mixer-demo/ && cp -r examples/node_modules/circomlib ~/mixer-demo/ && cd ~/mixer-demo && git init -q && git add -A && git commit -qm "mixer with MiMC"
```

```bash
claude mcp add circom-lens -e CIRCOM_LENS_ROOT="$PWD" -- npx -y circom-lens-mcp
```

Terminal: 100×30, font size 16, a dark theme. Hide the shell prompt's path if it is long.

### Shots

1. **0–3 s:** in `~/mixer-demo`, start `claude` and type `/mcp__circom-lens__optimize-circuit withdraw-mimc.circom`.
2. **3–7 s:** the agent calls `constraint_breakdown`; the result shows `MiMCFeistel` at 99.9% of 28421 non-linear constraints.
3. **7–11 s:** the agent replaces `MiMCSponge` with `Poseidon` in `HashOne` and `HashPair` (the same change as `examples/mixer/withdraw-poseidon.circom`).
4. **11–15 s:** the agent calls `diff_circuits` with `git_ref: "HEAD"`: `non-linear 28421 → 5360 (−81.1%)`. Hold the last frame for 2 seconds.

Speed up the agent's thinking pauses in editing; keep the tool results readable.

### Recording

Any screen recorder that exports GIF works (for example [VHS](https://github.com/charmbracelet/vhs) or Peek). Keep the GIF under 5 MB, save it as `docs/agent-demo.gif`, and add it to the README's "With an AI agent (MCP)" section with alt text that states the result.

## Social preview

`docs/social-preview.png` (1280×640) is the image GitHub shows when the repository link is shared. `scripts/demo/make-social-preview.py` draws it with Pillow from the mixer example's real diff; upload it under the repository's **Settings → General → Social preview**.

```bash
python3 scripts/demo/make-social-preview.py
```
