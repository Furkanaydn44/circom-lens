#!/usr/bin/env node
/**
 * Writes docs/demo.cast: an asciicast v2 recording of the README demo, built from
 * the real output of the local CLI build (run `npm run build` first). Render it with
 * agg (https://github.com/asciinema/agg); see docs/demo.md.
 *
 *   node scripts/demo/make-demo.mjs && agg --theme github-dark --font-size 15 \
 *     --last-frame-duration 4 docs/demo.cast docs/demo.gif
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const mixer = join(root, "examples", "mixer");
const cli = join(root, "packages", "cli", "dist", "main.js");

const WIDTH = 112;
const HEIGHT = 26;
const TYPE_DELAY = 0.03; // seconds per typed character
const PROMPT = "\x1b[32m$\x1b[0m ";
const DIM = (s) => `\x1b[2m${s}\x1b[0m`;

/** Each step is shown as a command typed after the prompt, followed by its real output. */
const steps = [
  {
    comment: "# Where do the constraints of this Tornado-style withdrawal circuit come from?",
    shown: "npx circom-lens breakdown withdraw-mimc.circom -l ../node_modules --by template --top 4",
    args: ["breakdown", "withdraw-mimc.circom", "-l", "../node_modules", "--by", "template", "--top", "4"],
  },
  {
    comment: "# MiMC is 99.9% of it. Swap MiMC for Poseidon and compare the two versions:",
    shown: "npx circom-lens diff withdraw-mimc.circom withdraw-poseidon.circom -l ../node_modules --by template --top 4",
    args: ["diff", "withdraw-mimc.circom", "withdraw-poseidon.circom", "-l", "../node_modules", "--by", "template", "--top", "4"],
  },
];

const events = [];
let t = 0.5;
const out = (text, delay = 0) => {
  t += delay;
  events.push([Number(t.toFixed(3)), "o", text]);
};
const type = (text) => {
  for (const ch of text) out(ch, TYPE_DELAY);
};

for (const [i, step] of steps.entries()) {
  if (i > 0) out("\r\n", 0.2);
  out(`${PROMPT + DIM(step.comment)}\r\n`, 0.3);
  out(PROMPT, 0.6);
  type(step.shown);
  const result = execFileSync(process.execPath, [cli, ...step.args], { cwd: mixer, encoding: "utf8" });
  out("\r\n", 0.4);
  // A short pause stands in for the compile; the real one takes about a second per circuit.
  t += 0.9;
  for (const line of result.trimEnd().split("\n")) out(`${line}\r\n`, 0.04);
  t += 2.2; // time to read
}
out(PROMPT, 0.2);

const header = { version: 2, width: WIDTH, height: HEIGHT, env: { TERM: "xterm-256color", SHELL: "/bin/bash" } };
const cast = `${[JSON.stringify(header), ...events.map((e) => JSON.stringify(e))].join("\n")}\n`;
writeFileSync(join(root, "docs", "demo.cast"), cast);
console.log(`docs/demo.cast: ${events.length} events, ${t.toFixed(1)} s`);
