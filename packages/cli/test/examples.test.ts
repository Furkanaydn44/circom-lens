/**
 * Golden tests on real circuits (examples/). They need the pinned npm packages
 * (`npm --prefix examples install --ignore-scripts`) and circom 2.2.3, because
 * constraint counts differ between circom versions. Otherwise they skip.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, test } from "vitest";

import { run } from "../src/run.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");
const CIRCOM_VERSION = "2.2.3";

const installed = existsSync(join(EXAMPLES, "node_modules", "circomlib"));
// Probe the binary the CLI will run: CIRCOM_PATH first, like core's compileCircuit.
const circomBin = process.env.CIRCOM_PATH || "circom";
const circomVersion = await promisify(execFile)(circomBin, ["--version"]).then(
  (r) => r.stdout.trim(),
  () => "none",
);
const ready = installed && new RegExp(`\\b${CIRCOM_VERSION.replaceAll(".", "\\.")}\\b`).test(circomVersion);
const why = !installed
  ? "examples/node_modules missing: run npm --prefix examples install --ignore-scripts"
  : `needs circom ${CIRCOM_VERSION}, found ${circomVersion}`;

// CI sets CIRCOM_LENS_REQUIRE_GOLDEN=1, so a missing prerequisite fails instead of skipping.
test.runIf(process.env.CIRCOM_LENS_REQUIRE_GOLDEN === "1")("golden prerequisites are present when CIRCOM_LENS_REQUIRE_GOLDEN=1", () => {
  expect(ready, why).toBe(true);
});

const nm = (p: string) => join(EXAMPLES, "node_modules", p);
const SEMAPHORE = [
  "-l",
  nm("@semaphore-protocol/circuits/src"),
  "-l",
  nm("circomlib/circuits"),
  "-l",
  nm("@zk-kit/binary-merkle-root.circom/src"),
];
const ZK_KIT = ["-l", nm("@zk-kit/circuits/circom"), "-l", nm("circomlib/circuits")];
const MIXER = ["-l", join(EXAMPLES, "node_modules")];

async function json<T>(argv: string[]): Promise<T> {
  let stdout = "";
  let stderr = "";
  const code = await run([...argv, "--json"], { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s), env: process.env });
  if (code !== 0) throw new Error(`exit ${code}: ${stderr}`);
  return JSON.parse(stdout) as T;
}

interface Totals {
  nonLinear: number;
  constraints: number;
  publicInputs: number;
  publicOutputs: number;
}
interface TemplateResult {
  totals: Totals;
  unnamedTemplates: number;
  templateNameIssues: string[];
  rows: { template: string; instances: number; variants: number; nonLinear: number }[];
}

const GOLDEN: [string, string[], Totals][] = [
  ["semaphore/main.circom", SEMAPHORE, { nonLinear: 9670, constraints: 27623, publicInputs: 2, publicOutputs: 2 }],
  ["zk-kit/eddsa-proof-main.circom", ZK_KIT, { nonLinear: 4192, constraints: 10884, publicInputs: 0, publicOutputs: 1 }],
  ["zk-kit/ecdh-main.circom", ZK_KIT, { nonLinear: 2554, constraints: 8131, publicInputs: 0, publicOutputs: 2 }],
  ["zk-kit/poseidon-proof-main.circom", ZK_KIT, { nonLinear: 244, constraints: 769, publicInputs: 0, publicOutputs: 1 }],
  ["mixer/withdraw-mimc.circom", MIXER, { nonLinear: 28421, constraints: 38247, publicInputs: 3, publicOutputs: 0 }],
  ["mixer/withdraw-poseidon.circom", MIXER, { nonLinear: 5360, constraints: 16878, publicInputs: 3, publicOutputs: 0 }],
];

describe.skipIf(!ready)(`golden results on real circuits (${ready ? `circom ${CIRCOM_VERSION}` : `skipped: ${why}`})`, () => {
  test.each(GOLDEN)("%s: totals match and every template is named", async (file, dirs, totals) => {
    const r = await json<TemplateResult>(["breakdown", join(EXAMPLES, file), ...dirs, "--by", "template"]);
    expect(r.totals).toMatchObject(totals);
    expect(r.unnamedTemplates).toBe(0);
    expect(r.templateNameIssues).toEqual([]);
  });

  test("mixer: both MiMCSponge variants are one row", async () => {
    const r = await json<TemplateResult>([
      "breakdown",
      join(EXAMPLES, "mixer/withdraw-mimc.circom"),
      ...MIXER,
      "--by",
      "template",
      "--top",
      "50",
    ]);
    expect(r.rows.filter((x) => x.template === "MiMCSponge")).toEqual([
      expect.objectContaining({ instances: 22, variants: 2, nonLinear: 28380 }),
    ]);
  });

  test("semaphore: ranked by own constraints, Sigma (inside Poseidon) comes first", async () => {
    const r = await json<TemplateResult>([
      "breakdown",
      join(EXAMPLES, "semaphore/main.circom"),
      ...SEMAPHORE,
      "--by",
      "template",
      "--sort",
      "self",
    ]);
    expect(r.rows[0]!.template).toBe("Sigma");
  });

  test("mixer: MiMC → Poseidon cuts non-linear constraints by 81.1%", async () => {
    const d = await json<{ totalDelta: { nonLinear: number; nonLinearPercent: number } }>([
      "diff",
      join(EXAMPLES, "mixer/withdraw-mimc.circom"),
      join(EXAMPLES, "mixer/withdraw-poseidon.circom"),
      ...MIXER,
    ]);
    expect(d.totalDelta).toMatchObject({ nonLinear: -23061, nonLinearPercent: -81.1 });
  });
});
