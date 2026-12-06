#!/usr/bin/env node
/**
 * Measures the on-chain gas of snarkjs-generated verifiers (Groth16, PLONK,
 * FFLONK) for a range of public signal counts, with Foundry, and writes
 * results.json. Core's cost formulas are fitted to that file, and a core test
 * fails if they drift from it. See README.md.
 *
 * Usage: node bench/gas/measure.mjs
 * Needs circom, snarkjs 0.7.6 and forge on PATH.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const HERE = import.meta.dirname;
const BUILD = join(HERE, "build");
const GENERATED = join(HERE, "generated");
const SNARKJS_VERSION = "0.7.6";
const PTAU_POWER = 14; // FFLONK needs about 9× the domain; the padded control circuit has a 2^10 domain
const ENTROPY = "circom-lens-bench";
const SYSTEMS = ["groth16", "plonk", "fflonk"];
const COUNTS = [1, 2, 4, 8, 16, 32];
/** One control point per system: n = 1 with this many extra constraints. */
const PAD = 1000;
/**
 * Proofs per point. PLONK and FFLONK verifiers invert field elements with a
 * Euclidean loop, so their gas varies with the (randomized) proof; Groth16's
 * does not. Several proofs per point capture that spread.
 */
const SAMPLES = 5;
const METRIC =
  "gas of a contract's external call to an already deployed verifier's verifyProof (cold account access and call overhead included; transaction base cost and outer calldata excluded)";

async function run(cmd, args, opts = {}) {
  try {
    return await exec(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim().split("\n").slice(-20).join("\n");
    throw new Error(`${cmd} ${args.join(" ")} failed:\n${out}`);
  }
}

const snarkjs = (...args) => run("snarkjs", args);

async function toolVersions() {
  // snarkjs --version prints its version, then its help, and exits 99.
  const snark = await exec("snarkjs", ["--version"]).then(
    (r) => r.stdout,
    (e) => String(e.stdout ?? ""),
  );
  if (!snark.includes(`snarkjs@${SNARKJS_VERSION}`)) {
    throw new Error(`needs snarkjs ${SNARKJS_VERSION}, found: ${snark.split("\n")[0]}`);
  }
  const circom = (await run("circom", ["--version"])).stdout.trim();
  const forge = (await run("forge", ["--version"])).stdout.split("\n")[0].trim();
  return { circom, snarkjs: SNARKJS_VERSION, forge };
}

/** A local powers-of-tau ceremony: tiny circuits need no download. */
async function ptau() {
  const final = join(BUILD, `pot${PTAU_POWER}.ptau`);
  if (existsSync(final)) return final;
  const p0 = join(BUILD, "pot_0.ptau");
  const p1 = join(BUILD, "pot_1.ptau");
  await snarkjs("powersoftau", "new", "bn128", String(PTAU_POWER), p0);
  await snarkjs("powersoftau", "contribute", p0, p1, `-e=${ENTROPY}`);
  await snarkjs("powersoftau", "prepare", "phase2", p1, final);
  await rm(p0);
  await rm(p1);
  return final;
}

/**
 * Compile Bench(n), or Padded(n, pad), and compute a witness with
 * in = 1, 3, 5, … (sum n²) and a = n.
 */
async function circuit(n, pad = 0) {
  const dir = join(BUILD, pad ? `n${n}pad${pad}` : `n${n}`);
  await mkdir(dir, { recursive: true });
  const main = join(dir, "main.circom");
  const include = join(HERE, "circuits", "bench.circom");
  await writeFile(
    main,
    `pragma circom 2.1.0;\ninclude "${include}";\ncomponent main {public [in]} = ${pad ? `Padded(${n}, ${pad})` : `Bench(${n})`};\n`,
  );
  await run("circom", [main, "--r1cs", "--wasm", "-o", dir]);
  const input = { in: Array.from({ length: n }, (_, i) => String(2 * i + 1)), a: String(n) };
  await writeFile(join(dir, "input.json"), JSON.stringify(input));
  const wtns = join(dir, "main.wtns");
  await snarkjs("wtns", "calculate", join(dir, "main_js", "main.wasm"), join(dir, "input.json"), wtns);
  const info = (await snarkjs("r1cs", "info", join(dir, "main.r1cs"))).stdout;
  const constraints = Number(/# of Constraints:\s*(\d+)/.exec(info)?.[1]);
  return { dir, r1cs: join(dir, "main.r1cs"), wtns, pad, constraints };
}

const contractName = (system, n, pad) =>
  `${system[0].toUpperCase()}${system.slice(1)}N${n}${pad ? `Pad${pad}` : ""}`;

/**
 * snarkjs prints Solidity-ish arguments: quoted or bare hex, and for PLONK no
 * comma between the two arrays. Normalize to JSON.
 */
function parseCalldata(text) {
  const quoted = text
    .replaceAll('"', "")
    .replace(/\]\s*\[/g, "],[")
    .replace(/0x[0-9a-fA-F]+/g, (h) => `"${h}"`);
  return JSON.parse(`[${quoted}]`);
}

/** Each element cast explicitly, so Solidity never infers a too-small literal type. */
function literal(value, type) {
  if (Array.isArray(value)) return `[${value.map((v) => literal(v, type)).join(", ")}]`;
  return type === "bytes32" ? `bytes32(uint256(${value}))` : `uint256(${value})`;
}

async function verifier(system, n, ptauFile, c) {
  const zkey = join(c.dir, `${system}.zkey`);
  if (system === "groth16") {
    const z0 = join(c.dir, "groth16_0.zkey");
    await snarkjs("groth16", "setup", c.r1cs, ptauFile, z0);
    await snarkjs("zkey", "contribute", z0, zkey, `-e=${ENTROPY}`);
  } else {
    await snarkjs(system, "setup", c.r1cs, ptauFile, zkey);
  }
  const vkey = join(c.dir, `${system}.vkey.json`);
  await snarkjs("zkey", "export", "verificationkey", zkey, vkey);

  const name = contractName(system, n, c.pad);
  const sol = join(c.dir, `${system}.sol`);
  await snarkjs("zkey", "export", "solidityverifier", zkey, sol);
  const source = (await readFile(sol, "utf8")).replace(/contract \w+Verifier\b/, `contract ${name}`);
  if (!source.includes(`contract ${name}`)) throw new Error(`cannot rename the ${system} verifier contract`);
  await writeFile(join(GENERATED, `${name}.sol`), source);

  const calls = [];
  for (let k = 0; k < SAMPLES; k++) {
    const proof = join(c.dir, `${system}.proof${k}.json`);
    const pub = join(c.dir, `${system}.public${k}.json`);
    await snarkjs(system, "prove", zkey, c.wtns, proof, pub);
    await snarkjs(system, "verify", vkey, pub, proof); // exits non-zero on an invalid proof
    const args = parseCalldata((await snarkjs("zkey", "export", "soliditycalldata", pub, proof)).stdout.trim());
    const types = system === "fflonk" ? ["bytes32", "uint256"] : args.map(() => "uint256");
    calls.push(args.map((a, i) => literal(a, types[i])).join(", "));
  }
  return { name, system, n, calls, constraints: c.constraints };
}

/**
 * One test contract per point. The verifier is deployed in setUp, so each test
 * calls an already deployed contract and pays the cold account access (EIP-2929)
 * that a real caller pays; a contract created in the same test would be warm.
 */
function testContracts(points) {
  return points.map((p) => {
    const tests = p.calls
      .map(
        (call, k) => `
    function test_${k}() public {
        ${p.name} verifier = v; // read the storage slot outside the measured window
        uint256 before = gasleft();
        bool ok = verifier.verifyProof(${call});
        uint256 used = before - gasleft();
        require(ok, "${p.name}: proof ${k} rejected");
        console.log("GAS ${p.system} ${p.n} ${p.constraints}", used);
    }`,
      )
      .join("\n");
    return {
      file: `Bench${p.name}.t.sol`,
      source: `// SPDX-License-Identifier: MIT
// Generated by bench/gas/measure.mjs. Do not edit.
pragma solidity ^0.8.0;

import {Test, console} from "forge-std/Test.sol";
import {${p.name}} from "./${p.name}.sol";

contract Bench${p.name} is Test {
    ${p.name} v;

    function setUp() public {
        v = new ${p.name}();
    }
${tests}
}
`,
    };
  });
}

/** Deployed bytecode size of each verifier, against the EIP-170 limit of 24576 bytes. */
async function bytecodeSize(name) {
  const artifact = JSON.parse(await readFile(join(HERE, "out", `${name}.sol`, `${name}.json`), "utf8"));
  return (artifact.deployedBytecode.object.length - 2) / 2;
}

async function forgeStd() {
  if (existsSync(join(HERE, "lib", "forge-std"))) return;
  await run("forge", ["install", "--no-git", "foundry-rs/forge-std"], { cwd: HERE });
}

/** Gas samples from forge's JSON, grouped into one point per circuit and system. */
function parseGas(json) {
  const results = JSON.parse(json);
  const samples = [];
  const failed = [];
  for (const suite of Object.values(results)) {
    for (const [name, result] of Object.entries(suite.test_results)) {
      if (result.status !== "Success") failed.push(`${name}: ${result.reason ?? result.status}`);
      for (const log of result.decoded_logs ?? []) {
        const m = /^GAS (\w+) (\d+) (\d+) (\d+)$/.exec(log.trim());
        if (m) samples.push({ system: m[1], publicSignals: Number(m[2]), constraints: Number(m[3]), gas: Number(m[4]) });
      }
    }
  }
  if (failed.length > 0) throw new Error(`forge tests failed:\n${failed.join("\n")}`);
  const points = new Map();
  for (const s of samples) {
    const key = `${s.system} ${s.publicSignals} ${s.constraints}`;
    const point = points.get(key) ?? { system: s.system, publicSignals: s.publicSignals, constraints: s.constraints, samples: [] };
    point.samples.push(s.gas);
    points.set(key, point);
  }
  return [...points.values()].map((p) => {
    const sorted = p.samples.sort((a, b) => a - b);
    if (sorted.length !== SAMPLES) throw new Error(`${p.system} n=${p.publicSignals}: ${sorted.length} samples`);
    return { ...p, gas: { min: sorted[0], max: sorted.at(-1) }, samples: sorted };
  });
}

/** The constraint count of the unpadded circuit with n public signals. */
function smallest(points, n) {
  return Math.min(...points.filter((p) => p.publicSignals === n).map((p) => p.constraints));
}

async function main() {
  const tools = await toolVersions();
  await mkdir(BUILD, { recursive: true });
  await rm(GENERATED, { recursive: true, force: true });
  await mkdir(GENERATED, { recursive: true });
  const ptauFile = await ptau();

  const points = [];
  for (const n of COUNTS) {
    const c = await circuit(n);
    for (const system of SYSTEMS) {
      process.stderr.write(`${system} n=${n}\n`);
      points.push(await verifier(system, n, ptauFile, c));
    }
  }
  const big = await circuit(1, PAD);
  for (const system of SYSTEMS) {
    process.stderr.write(`${system} n=1 pad=${PAD}\n`);
    points.push(await verifier(system, 1, ptauFile, big));
  }
  for (const t of testContracts(points)) await writeFile(join(GENERATED, t.file), t.source);
  await forgeStd();

  const config = await readFile(join(HERE, "foundry.toml"), "utf8");
  const solc = /solc\s*=\s*"([^"]+)"/.exec(config)?.[1];
  const evm = /evm_version\s*=\s*"([^"]+)"/.exec(config)?.[1];
  const optimizerRuns = /^optimizer\s*=\s*true/m.test(config)
    ? Number(/optimizer_runs\s*=\s*(\d+)/.exec(config)?.[1])
    : null;
  // -vv puts console.log output into decoded_logs.
  const { stdout } = await run("forge", ["test", "--json", "-vv"], { cwd: HERE });
  const order = (a, b) =>
    SYSTEMS.indexOf(a.system) - SYSTEMS.indexOf(b.system) || a.publicSignals - b.publicSignals;
  const all = parseGas(stdout);
  const measured = all.filter((p) => p.constraints === smallest(all, p.publicSignals)).sort(order);
  const sizeCheck = all.filter((p) => p.constraints !== smallest(all, p.publicSignals)).sort(order);
  if (measured.length !== SYSTEMS.length * COUNTS.length || sizeCheck.length !== SYSTEMS.length) {
    throw new Error(`expected ${SYSTEMS.length * COUNTS.length} + ${SYSTEMS.length} points, got ${all.length}`);
  }
  const sizes = new Map();
  for (const p of points) sizes.set(`${p.system} ${p.n} ${p.constraints}`, await bytecodeSize(p.name));
  const withSize = (p) => ({ ...p, deployedBytes: sizes.get(`${p.system} ${p.publicSignals} ${p.constraints}`) });
  const out = {
    tools: { ...tools, solc, optimizerRuns, evm },
    metric: METRIC,
    samplesPerPoint: SAMPLES,
    points: measured.map(withSize),
    sizeCheck: {
      note: `n = 1 with ${PAD} extra constraints, compared with the n = 1 point above`,
      points: sizeCheck.map(withSize),
    },
  };
  await writeFile(join(HERE, "results.json"), `${JSON.stringify(out, null, 2)}\n`);
  for (const p of [...measured, ...sizeCheck]) {
    const n = String(p.publicSignals).padStart(2);
    console.log(`${p.system.padEnd(8)} n=${n} constraints=${p.constraints}  ${p.gas.min}–${p.gas.max}`);
  }
}

main().catch((err) => {
  console.error(`measure: ${err.message}`);
  process.exit(1);
});
