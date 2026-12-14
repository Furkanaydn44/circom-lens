// src/github.ts
import { randomBytes } from "crypto";
import { appendFile, readFile } from "fs/promises";
async function readPullRequest(env) {
  const name = env.GITHUB_EVENT_NAME;
  const path = env.GITHUB_EVENT_PATH;
  if (name !== "pull_request" && name !== "pull_request_target" || path === void 0) return null;
  const event = JSON.parse(await readFile(path, "utf8"));
  const pr = event.pull_request;
  const owner = event.repository?.owner?.login;
  const repo = event.repository?.name;
  if (pr?.number === void 0 || !pr.base?.sha || !pr.head?.sha || !owner || !repo) return null;
  return { owner, repo, number: pr.number, baseSha: pr.base.sha, headSha: pr.head.sha };
}
function workflowCommand(kind, message) {
  const encoded = message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::${kind}::${encoded}`;
}
async function setOutput(env, name, value) {
  const file = env.GITHUB_OUTPUT;
  if (file === void 0 || file === "") return;
  let delimiter;
  do
    delimiter = `ghadelimiter_${randomBytes(12).toString("hex")}`;
  while (value.includes(delimiter));
  await appendFile(file, `${name}<<${delimiter}
${value}
${delimiter}
`);
}
async function appendSummary(env, markdown) {
  const file = env.GITHUB_STEP_SUMMARY;
  if (file === void 0 || file === "") return;
  await appendFile(file, `${markdown}
`);
}

// src/run.ts
import { execFile as execFile4 } from "child_process";
import { realpath as realpath4 } from "fs/promises";
import { dirname as dirname3, isAbsolute as isAbsolute3, relative as relative2, resolve as resolve6, sep as sep4 } from "path";
import { promisify as promisify2 } from "util";

// ../core/dist/attribute/index.js
var ROOT = "main";
function splitPath(name) {
  return name.split(".");
}
function parentPath(path) {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? ROOT : path.slice(0, dot);
}
function properPrefixes(path) {
  const out = [];
  for (let dot = path.lastIndexOf("."); dot > 0; dot = path.lastIndexOf(".", dot - 1)) {
    out.push(path.slice(0, dot));
  }
  return out;
}
function templateIds(candidates) {
  const ids = new Map(candidates);
  const implied = /* @__PURE__ */ new Map();
  for (const [path, id] of candidates) {
    for (const prefix of properPrefixes(path)) {
      if (!candidates.has(prefix))
        implied.set(prefix, Math.max(implied.get(prefix) ?? id, id));
    }
  }
  if (!candidates.has(ROOT) && !implied.has(ROOT) && candidates.size > 0) {
    implied.set(ROOT, Math.max(...candidates.values()));
  }
  for (const [path, id] of implied)
    ids.set(path, id);
  return ids;
}
function resolveInstances(ids) {
  const resolved = /* @__PURE__ */ new Map();
  for (const [path, id] of ids) {
    const owners = properPrefixes(path).filter((p) => ids.get(p) === id);
    resolved.set(path, owners.at(-1) ?? path);
  }
  return resolved;
}
function buildComponentIndex(entries) {
  const candidates = /* @__PURE__ */ new Map();
  for (const e of entries) {
    const path = parentPath(e.name);
    if (!candidates.has(path))
      candidates.set(path, e.componentId);
  }
  const ids = templateIds(candidates);
  const resolved = resolveInstances(ids);
  const instances = /* @__PURE__ */ new Map();
  for (const [path, instance] of resolved) {
    if (path === instance)
      instances.set(path, { templateId: ids.get(path) });
  }
  const sorted = new Map([...instances].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const owners = [];
  for (const e of entries) {
    if (e.wireId !== null)
      owners[e.wireId] = resolved.get(parentPath(e.name));
  }
  return {
    instances: sorted,
    ownerOfWire: (wire) => wire === 0 ? void 0 : owners[wire]
  };
}
var PathTree = class {
  ids = /* @__PURE__ */ new Map();
  paths = [];
  parent = [];
  depth = [];
  constructor() {
    this.intern(ROOT);
  }
  intern(path) {
    const known = this.ids.get(path);
    if (known !== void 0)
      return known;
    const parent = path === ROOT ? -1 : this.intern(parentPath(path));
    const id = this.paths.length;
    this.ids.set(path, id);
    this.paths.push(path);
    this.parent.push(parent);
    this.depth.push(parent < 0 ? 0 : this.depth[parent] + 1);
    return id;
  }
  lca(a, b) {
    while (this.depth[a] > this.depth[b])
      a = this.parent[a];
    while (this.depth[b] > this.depth[a])
      b = this.parent[b];
    while (a !== b) {
      a = this.parent[a];
      b = this.parent[b];
    }
    return a;
  }
};
function attributeConstraints(r1cs, index) {
  const tree = new PathTree();
  const wireNode = new Int32Array(r1cs.header.nWires).fill(-1);
  for (let w = 1; w < r1cs.header.nWires; w++) {
    const owner = index.ownerOfWire(w);
    if (owner !== void 0)
      wireNode[w] = tree.intern(owner);
  }
  const owners = new Array(r1cs.header.nConstraints);
  for (let i = 0; i < r1cs.header.nConstraints; i++) {
    let node = -1;
    for (const lc of ["a", "b", "c"]) {
      for (const w of r1cs.wires(i, lc)) {
        const n = wireNode[w];
        if (n >= 0)
          node = node < 0 ? n : tree.lca(node, n);
      }
    }
    owners[i] = node < 0 ? ROOT : tree.paths[node];
  }
  return owners;
}

// ../core/dist/breakdown/index.js
import { resolve as resolve3 } from "path";

// ../core/dist/circom/index.js
import { execFile } from "child_process";
import { mkdtemp, readFile as readFile2, rm, stat } from "fs/promises";
import { tmpdir } from "os";
import { basename, extname, join, resolve } from "path";

// ../core/dist/errors.js
var CircomLensError = class extends Error {
  name = "CircomLensError";
};
var R1csFormatError = class extends CircomLensError {
  name = "R1csFormatError";
};
var SymFormatError = class extends CircomLensError {
  name = "SymFormatError";
};
var CircomNotFoundError = class extends CircomLensError {
  name = "CircomNotFoundError";
};
var CircomVersionError = class extends CircomLensError {
  name = "CircomVersionError";
};
var SourceFileError = class extends CircomLensError {
  name = "SourceFileError";
};
var CompileError = class extends CircomLensError {
  diagnostics;
  name = "CompileError";
  constructor(message, diagnostics) {
    super(message);
    this.diagnostics = diagnostics;
  }
};
var InvariantError = class extends CircomLensError {
  name = "InvariantError";
};
var GitRefError = class extends CircomLensError {
  name = "GitRefError";
};

// ../core/dist/circom/diagnostics.js
var ANSI = /\x1b\[[0-9;]*m/g;
var HEADER = /^(error|warning)(?:\[([A-Za-z0-9]+)\])?:\s*(.*)$/;
var LOCATION = /┌─\s*"?([^"]+?)"?:(\d+):(\d+)\s*$/;
var NOTE = /^\s*=\s+(.*)$/;
function parseCircomDiagnostics(output) {
  const diagnostics = [];
  let current;
  for (const raw2 of output.replace(ANSI, "").split(/\r?\n/)) {
    const header = HEADER.exec(raw2);
    if (header) {
      current = {
        severity: header[1],
        code: header[2] ?? null,
        message: header[3].trim(),
        file: null,
        line: null,
        column: null
      };
      diagnostics.push(current);
      continue;
    }
    if (current === void 0)
      continue;
    const location = LOCATION.exec(raw2);
    if (location && current.file === null) {
      current.file = location[1];
      current.line = Number(location[2]);
      current.column = Number(location[3]);
      continue;
    }
    const note = NOTE.exec(raw2);
    if (note)
      current.message += `; ${note[1].trim()}`;
  }
  return diagnostics;
}

// ../core/dist/circom/index.js
var INSTALL_URL = "https://docs.circom.io/getting-started/installation/";
var MIN_VERSION = [2, 1, 0];
var MAX_OUTPUT = 64 * 1024 * 1024;
function run(bin, args, timeoutMs) {
  const options = { maxBuffer: MAX_OUTPUT, encoding: "utf8", killSignal: "SIGKILL", timeout: timeoutMs ?? 0 };
  return new Promise((resolvePromise, reject) => {
    execFile(bin, args, options, (err, stdout, stderr) => {
      const output = `${stdout}
${stderr}`;
      if (err === null)
        return resolvePromise({ exitCode: 0, output });
      if (timeoutMs !== void 0 && err.killed) {
        return reject(new CompileError(`circom did not finish within ${timeoutMs} ms and was stopped`, []));
      }
      if (typeof err.code === "number")
        return resolvePromise({ exitCode: err.code, output });
      if (err.code === "ENOENT" || err.code === "EACCES") {
        return reject(new CircomNotFoundError(`circom was not found or is not executable (tried "${bin}"). Install circom >= ${MIN_VERSION.join(".")} (${INSTALL_URL}) or set CIRCOM_PATH to the circom binary.`));
      }
      if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return reject(new CompileError(`circom wrote more than ${MAX_OUTPUT / 1024 / 1024} MiB of output; aborted`, []));
      }
      if (err.signal)
        return resolvePromise({ exitCode: -1, output: `${output}
circom was terminated by ${err.signal}` });
      reject(err);
    });
  });
}
async function circomVersion(bin, timeoutMs) {
  const { output } = await run(bin, ["--version"], timeoutMs);
  const match = /circom compiler (\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match)
    throw new CircomVersionError(`could not read the circom version from "${bin} --version"`);
  const version = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (version[i] > MIN_VERSION[i])
      break;
    if (version[i] < MIN_VERSION[i]) {
      throw new CircomVersionError(`circom ${version.join(".")} is too old; circom-lens needs >= ${MIN_VERSION.join(".")} (${INSTALL_URL})`);
    }
  }
  return version.join(".");
}
function describeFailure(source, diagnostics) {
  const first = diagnostics.find((d) => d.severity === "error");
  if (first === void 0)
    return `circom failed to compile ${source}`;
  const where = first.file === null ? "" : ` (${first.file}:${first.line}:${first.column})`;
  return `circom failed to compile ${source}: ${first.message}${where}`;
}
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
async function makeOutDir() {
  try {
    return await mkdtemp(join(tmpdir(), "circom-lens-"));
  } catch (err) {
    throw new CircomLensError(`could not create a temporary directory in ${tmpdir()}: ${errorMessage(err)}`);
  }
}
async function readOutput(path) {
  try {
    return await readFile2(path);
  } catch (err) {
    if (err.code !== "ENOENT")
      throw err;
    throw new CompileError(`circom exited successfully but did not write ${basename(path)}`, []);
  }
}
async function compileCircuit(opts) {
  const env = opts.env ?? process.env;
  const bin = env.CIRCOM_PATH || "circom";
  const optimization = opts.optimization ?? "O0";
  const source = resolve(opts.source);
  const { timeoutMs } = opts;
  if (timeoutMs !== void 0 && (!Number.isInteger(timeoutMs) || timeoutMs < 1)) {
    throw new RangeError(`timeoutMs must be a positive integer, got ${timeoutMs}`);
  }
  const info = await stat(source).catch(() => void 0);
  if (info === void 0 || !info.isFile())
    throw new SourceFileError(`no such circuit file: ${source}`);
  const version = await circomVersion(bin, timeoutMs);
  const outDir = await makeOutDir();
  try {
    const args = [source, "--r1cs", "--sym", `--${optimization}`, "-o", outDir];
    for (const dir of opts.includeDirs ?? [])
      args.push("-l", resolve(dir));
    const { exitCode, output } = await run(bin, args, timeoutMs);
    const diagnostics = parseCircomDiagnostics(output);
    if (exitCode !== 0) {
      const errors = diagnostics.filter((d) => d.severity === "error");
      const reported = errors.length > 0 ? errors : [{ severity: "error", code: null, message: output.trim().slice(-2e3), file: null, line: null, column: null }];
      throw new CompileError(describeFailure(source, reported), reported);
    }
    const stem = basename(source, extname(source));
    return {
      r1cs: await readOutput(join(outDir, `${stem}.r1cs`)),
      sym: (await readOutput(join(outDir, `${stem}.sym`))).toString("utf8"),
      circomVersion: version,
      optimization,
      warnings: diagnostics.filter((d) => d.severity === "warning")
    };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

// ../core/dist/r1cs/index.js
var MAGIC = [114, 49, 99, 115];
var SUPPORTED_VERSION = 1;
var SECTION_HEADER = 1;
var SECTION_CONSTRAINTS = 2;
var SECTION_WIRE2LABEL = 3;
var REQUIRED_SECTIONS = [SECTION_HEADER, SECTION_CONSTRAINTS, SECTION_WIRE2LABEL];
var LC_INDEX = { a: 0, b: 1, c: 2 };
var Cursor = class {
  bytes;
  end;
  view;
  pos;
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.end = end;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = start;
  }
  need(n) {
    if (this.pos + n > this.end) {
      throw new R1csFormatError(`unexpected end of data at offset ${this.pos}: need ${n} bytes, ${this.end - this.pos} left`);
    }
  }
  skip(n) {
    this.need(n);
    this.pos += n;
  }
  take(n) {
    this.need(n);
    this.pos += n;
    return this.bytes.subarray(this.pos - n, this.pos);
  }
  u32() {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  u64() {
    this.need(8);
    const v = this.view.getBigUint64(this.pos, true);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new R1csFormatError(`64-bit value ${v} at offset ${this.pos} is too large`);
    }
    this.pos += 8;
    return Number(v);
  }
  field(size) {
    const b = this.take(size);
    let v = 0n;
    for (let i = size - 1; i >= 0; i--)
      v = v << 8n | BigInt(b[i]);
    return v;
  }
};
function readSectionTable(cur) {
  const magic = cur.take(4);
  if (!MAGIC.every((byte, i) => magic[i] === byte)) {
    throw new R1csFormatError(`bad magic ${Buffer.from(magic).toString("hex")}, expected "r1cs"`);
  }
  const version = cur.u32();
  if (version !== SUPPORTED_VERSION) {
    throw new R1csFormatError(`unsupported R1CS version ${version}`);
  }
  const nSections = cur.u32();
  const table = /* @__PURE__ */ new Map();
  for (let i = 0; i < nSections; i++) {
    const type = cur.u32();
    const size = cur.u64();
    const offset = cur.pos;
    cur.skip(size);
    if (table.has(type))
      throw new R1csFormatError(`duplicate section type ${type}`);
    table.set(type, { offset, size });
  }
  if (cur.pos !== cur.end) {
    throw new R1csFormatError(`${cur.end - cur.pos} trailing bytes after last section`);
  }
  for (const type of REQUIRED_SECTIONS) {
    if (!table.has(type))
      throw new R1csFormatError(`missing required section type ${type}`);
  }
  return table;
}
function sectionCursor(bytes, table, type) {
  const { offset, size } = table.get(type);
  return new Cursor(bytes, offset, offset + size);
}
function expectConsumed(cur, name) {
  if (cur.pos !== cur.end) {
    throw new R1csFormatError(`${name} section has ${cur.end - cur.pos} unread bytes; size field disagrees with content`);
  }
}
function parseHeader(cur) {
  const fieldSize = cur.u32();
  if (fieldSize === 0 || fieldSize % 8 !== 0) {
    throw new R1csFormatError(`field size ${fieldSize} is not a positive multiple of 8`);
  }
  const header = {
    fieldSize,
    prime: cur.field(fieldSize),
    nWires: cur.u32(),
    nPubOut: cur.u32(),
    nPubIn: cur.u32(),
    nPrvIn: cur.u32(),
    nLabels: cur.u64(),
    nConstraints: cur.u32()
  };
  expectConsumed(cur, "header");
  if (header.prime < 2n)
    throw new R1csFormatError(`invalid prime ${header.prime}`);
  if (1 + header.nPubOut + header.nPubIn > header.nWires) {
    throw new R1csFormatError("input/output counts exceed number of wires");
  }
  return header;
}
function parseConstraints(cur, header) {
  const nLcs = 3 * header.nConstraints;
  const offsets = new Uint32Array(nLcs + 1);
  const wires = new Uint32Array(Math.floor((cur.end - cur.pos) / (4 + header.fieldSize)));
  let t = 0;
  for (let k = 0; k < nLcs; k++) {
    offsets[k] = t;
    const nTerms = cur.u32();
    for (let j = 0; j < nTerms; j++) {
      const wire = cur.u32();
      if (wire >= header.nWires) {
        throw new R1csFormatError(`wire id ${wire} out of range (nWires=${header.nWires})`);
      }
      cur.skip(header.fieldSize);
      wires[t++] = wire;
    }
  }
  offsets[nLcs] = t;
  expectConsumed(cur, "constraints");
  return { wires: wires.subarray(0, t), offsets };
}
function parseWire2Label(cur, header) {
  const labels = new Float64Array(header.nWires);
  for (let w = 0; w < header.nWires; w++)
    labels[w] = cur.u64();
  expectConsumed(cur, "wire2label");
  if (labels[0] !== 0)
    throw new R1csFormatError(`wire 0 must map to label 0, got ${labels[0]}`);
  return labels;
}
var ParsedR1cs = class {
  header;
  store;
  labels;
  constructor(header, store, labels) {
    this.header = header;
    this.store = store;
    this.labels = labels;
  }
  wires(constraint, lc) {
    this.checkConstraint(constraint);
    const k = 3 * constraint + LC_INDEX[lc];
    return this.store.wires.subarray(this.store.offsets[k], this.store.offsets[k + 1]);
  }
  isLinear(constraint) {
    return this.constantOnly(constraint, "a") || this.constantOnly(constraint, "b");
  }
  labelOf(wire) {
    if (!Number.isInteger(wire) || wire < 0 || wire >= this.header.nWires) {
      throw new RangeError(`wire ${wire} out of range (nWires=${this.header.nWires})`);
    }
    return this.labels[wire];
  }
  constantOnly(constraint, lc) {
    return this.wires(constraint, lc).every((w) => w === 0);
  }
  checkConstraint(i) {
    if (!Number.isInteger(i) || i < 0 || i >= this.header.nConstraints) {
      throw new RangeError(`constraint ${i} out of range (nConstraints=${this.header.nConstraints})`);
    }
  }
};
function parseR1cs(bytes) {
  const table = readSectionTable(new Cursor(bytes));
  const header = parseHeader(sectionCursor(bytes, table, SECTION_HEADER));
  const store = parseConstraints(sectionCursor(bytes, table, SECTION_CONSTRAINTS), header);
  const labels = parseWire2Label(sectionCursor(bytes, table, SECTION_WIRE2LABEL), header);
  return new ParsedR1cs(header, store, labels);
}

// ../core/dist/source/index.js
import { readFile as readFile3, realpath, stat as stat2 } from "fs/promises";
import { dirname, isAbsolute, resolve as resolve2, sep } from "path";
var IDENT = "[A-Za-z_$][\\w$]*";
var INCLUDE_RE = /\binclude\s*"([^"]*)"/g;
var TEMPLATE_RE = new RegExp(`\\btemplate\\s+(?:(?:parallel|custom)\\s+)*(${IDENT})\\s*\\(`, "g");
var MAIN_RE = new RegExp(`\\bcomponent\\s+main\\b[^=;]*=\\s*(?:parallel\\s+)?(${IDENT})\\s*\\(`);
var ASSIGN_RE = new RegExp(`(?<![\\w$.])(${IDENT})\\s*(?:\\[[^\\]]*\\]\\s*)*=(?!=)\\s*(?:parallel\\s+)?(${IDENT})\\s*\\(`, "g");
function stripComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      const stop = end < 0 ? text.length : end + 1;
      out += text.slice(i, stop);
      i = stop;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
function blockEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{")
      depth++;
    else if (text[i] === "}" && --depth === 0)
      return i + 1;
  }
  return text.length;
}
async function isFile(path) {
  try {
    return (await stat2(path)).isFile();
  } catch (err) {
    const code2 = err.code;
    if (code2 === "ENOENT" || code2 === "ENOTDIR")
      return false;
    throw err;
  }
}
function errorMessage2(err) {
  return err instanceof Error ? err.message : String(err);
}
async function scanSource(source, includeDirs = []) {
  const entry = resolve2(source);
  let entryText;
  let entryReal;
  try {
    entryReal = await realpath(entry);
    entryText = await readFile3(entryReal, "utf8");
  } catch (err) {
    throw new SourceFileError(`cannot read circuit source ${entry}: ${errorMessage2(err)}`);
  }
  const issues = [];
  const unresolvedIncludes = [];
  const raw2 = /* @__PURE__ */ new Map();
  const visited = /* @__PURE__ */ new Set();
  let mainTemplate = null;
  const scanText = async (file, dir, text, isEntry) => {
    visited.add(file);
    const code2 = stripComments(text);
    if (isEntry)
      mainTemplate = MAIN_RE.exec(code2)?.[1] ?? null;
    for (const m of code2.matchAll(TEMPLATE_RE)) {
      const name = m[1];
      if (raw2.has(name))
        continue;
      const open = code2.indexOf("{", m.index + m[0].length);
      if (open < 0)
        continue;
      const body = code2.slice(open, blockEnd(code2, open));
      const vars = /* @__PURE__ */ new Map();
      for (const a of body.matchAll(ASSIGN_RE)) {
        const list2 = vars.get(a[1]) ?? [];
        if (!list2.includes(a[2]))
          list2.push(a[2]);
        vars.set(a[1], list2);
      }
      raw2.set(name, vars);
    }
    for (const inc of code2.matchAll(INCLUDE_RE)) {
      const target = inc[1];
      const join4 = (dir2) => isAbsolute(target) ? target : `${dir2}${sep}${target}`;
      const candidates = [join4(dir), ...includeDirs.map(join4)];
      const unresolved = () => unresolvedIncludes.push({ include: target, from: file });
      let found;
      try {
        for (const c of candidates) {
          if (await isFile(c)) {
            found = c;
            break;
          }
        }
      } catch (err) {
        issues.push(`include "${target}" from ${file} could not be read: ${errorMessage2(err)}`);
        unresolved();
        continue;
      }
      if (found === void 0) {
        issues.push(`include "${target}" from ${file} not found`);
        unresolved();
        continue;
      }
      let real;
      let incText;
      try {
        real = await realpath(found);
        if (visited.has(real))
          continue;
        incText = await readFile3(real, "utf8");
      } catch (err) {
        issues.push(`include "${target}" from ${file} could not be read: ${errorMessage2(err)}`);
        unresolved();
        continue;
      }
      await scanText(real, dirname(real), incText, false);
    }
  };
  await scanText(entryReal, dirname(entry), entryText, true);
  const templates = /* @__PURE__ */ new Map();
  for (const [name, vars] of raw2) {
    const kept = /* @__PURE__ */ new Map();
    for (const [v, candidates] of vars) {
      const known = candidates.filter((c) => raw2.has(c));
      if (known.length > 0)
        kept.set(v, known);
    }
    templates.set(name, kept);
  }
  return { mainTemplate, templates, issues, files: [...visited], unresolvedIncludes };
}

// ../core/dist/sym/index.js
var INTEGER = /^-?\d+$/;
function parseId(raw2, lineNo) {
  const value = Number(raw2);
  if (!INTEGER.test(raw2) || !Number.isSafeInteger(value)) {
    throw new SymFormatError(`line ${lineNo}: id field "${raw2}" is not an integer`);
  }
  return value;
}
function parseSym(text) {
  const entries = [];
  const seenLabels = /* @__PURE__ */ new Set();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i].replace(/\r$/, "");
    if (line.trim() === "")
      continue;
    const first = line.indexOf(",");
    const second = line.indexOf(",", first + 1);
    const third = line.indexOf(",", second + 1);
    if (first < 0 || second < 0 || third < 0) {
      throw new SymFormatError(`line ${lineNo}: expected 4 comma-separated fields`);
    }
    const labelId = parseId(line.slice(0, first), lineNo);
    const wireId = parseId(line.slice(first + 1, second), lineNo);
    const componentId = parseId(line.slice(second + 1, third), lineNo);
    const name = line.slice(third + 1).trim();
    if (labelId < 0 || componentId < 0 || wireId < -1 || name === "") {
      throw new SymFormatError(`line ${lineNo}: invalid field value`);
    }
    if (seenLabels.has(labelId)) {
      throw new SymFormatError(`line ${lineNo}: duplicate label id ${labelId}`);
    }
    seenLabels.add(labelId);
    entries.push({ labelId, wireId: wireId === -1 ? null : wireId, componentId, name });
  }
  return entries;
}
function checkSymMatchesR1cs(r1cs, entries) {
  const { nLabels, nWires } = r1cs.header;
  const named = new Uint8Array(nWires);
  for (const entry of entries) {
    if (entry.labelId >= nLabels) {
      throw new SymFormatError(`${entry.name}: label ${entry.labelId} >= nLabels (${nLabels})`);
    }
    if (entry.wireId === null)
      continue;
    if (entry.wireId >= nWires) {
      throw new SymFormatError(`${entry.name}: wire ${entry.wireId} >= nWires (${nWires})`);
    }
    const expected = r1cs.labelOf(entry.wireId);
    if (expected !== entry.labelId) {
      throw new SymFormatError(`${entry.name}: wire ${entry.wireId} has label ${expected} in r1cs, ${entry.labelId} in .sym`);
    }
    named[entry.wireId] = 1;
  }
  const unnamed = [];
  for (let w = 1; w < nWires; w++)
    if (named[w] === 0)
      unnamed.push(w);
  if (unnamed.length > 0) {
    const shown = unnamed.slice(0, 10).join(", ");
    const more = unnamed.length > 10 ? ` and ${unnamed.length - 10} more` : "";
    throw new SymFormatError(`wires without a name: ${shown}${more}`);
  }
}

// ../core/dist/templates/index.js
var ANONYMOUS_RE = /^([A-Za-z_$][\w$]*)_(\d+)_(\d+)$/;
function parseAnonymous(variable) {
  const m = ANONYMOUS_RE.exec(variable);
  return m === null ? null : { template: m[1], line: Number(m[2]), offset: Number(m[3]) };
}
var NO_TEMPLATE = "(no template)";
function resolveTemplateNames(index, scan) {
  const issues = [...scan.issues];
  const explained = /* @__PURE__ */ new Set();
  const explain = (parent, variable, text) => {
    const key = `${parent}\0${variable}`;
    if (explained.has(key))
      return;
    explained.add(key);
    issues.push(text);
  };
  const byPath = /* @__PURE__ */ new Map();
  const nameOf = (path) => {
    const known = byPath.get(path);
    if (known !== void 0)
      return known;
    let name = null;
    if (path === ROOT)
      name = scan.mainTemplate;
    else {
      const dot = path.lastIndexOf(".");
      const parent = nameOf(path.slice(0, dot));
      const segment = path.slice(dot + 1);
      const variable = segment.replace(/\[.*$/, "");
      const vars = parent === null ? void 0 : scan.templates.get(parent);
      const candidates = vars?.get(variable);
      if (candidates !== void 0) {
        if (candidates.length === 1)
          name = candidates[0];
        else {
          explain(parent, variable, `"${variable}" in template ${parent} is assigned several templates: ${candidates.join(", ")} (e.g. ${path})`);
        }
      } else if (parent !== null) {
        const anon = ANONYMOUS_RE.exec(variable);
        if (anon !== null && scan.templates.has(anon[1]))
          name = anon[1];
        else
          explain(parent, variable, `no component assignment for "${variable}" found in template ${parent} (e.g. ${path})`);
      }
    }
    byPath.set(path, name);
    return name;
  };
  const seen = /* @__PURE__ */ new Map();
  for (const [path, { templateId }] of index.instances) {
    if (splitPath(path)[0] !== ROOT)
      continue;
    const name = nameOf(path);
    if (name === null)
      continue;
    const prev = seen.get(templateId);
    if (prev === void 0)
      seen.set(templateId, name);
    else if (prev !== null && prev !== name) {
      seen.set(templateId, null);
      issues.push(`templateId ${templateId} resolves to both ${[prev, name].sort().join(" and ")}`);
    }
  }
  const names = /* @__PURE__ */ new Map();
  for (const [id, name] of seen)
    if (name !== null)
      names.set(id, name);
  return { names, issues };
}
function templateLabel(analysis, templateId) {
  if (templateId === null)
    return NO_TEMPLATE;
  return analysis.templateNames.get(templateId) ?? `template#${templateId}`;
}
function groupTemplates(analysis, key) {
  const { totals } = analysis;
  const groups = /* @__PURE__ */ new Map();
  const ids = /* @__PURE__ */ new Map();
  const keyOf = (n) => key === "name" || n.templateId === null ? templateLabel(analysis, n.templateId) : `#${n.templateId}`;
  const active = /* @__PURE__ */ new Map();
  const visit = (n) => {
    const k = keyOf(n);
    let row = groups.get(k);
    if (row === void 0) {
      row = {
        template: templateLabel(analysis, n.templateId),
        templateId: n.templateId,
        instances: 0,
        self: 0,
        selfNonLinear: 0,
        cumulative: 0,
        nonLinear: 0,
        percent: 0,
        selfPercent: 0,
        example: n.path,
        variants: 0
      };
      groups.set(k, row);
      ids.set(k, /* @__PURE__ */ new Set());
    }
    ids.get(k).add(n.templateId);
    row.instances++;
    row.self += n.self;
    row.selfNonLinear += n.selfNonLinear;
    if (n.path < row.example)
      row.example = n.path;
    if (n.templateId !== null && (row.templateId === null || n.templateId < row.templateId)) {
      row.templateId = n.templateId;
    }
    const depth = active.get(k) ?? 0;
    if (depth === 0) {
      row.cumulative += n.cumulative;
      row.nonLinear += n.cumulativeNonLinear;
    }
    active.set(k, depth + 1);
    for (const child of n.children)
      visit(child);
    active.set(k, depth);
  };
  visit(analysis.tree);
  for (const [k, row] of groups)
    row.variants = ids.get(k).size;
  const rows = [...groups.values()];
  const selfSum = rows.reduce((s, r) => s + r.self, 0);
  if (selfSum !== totals.constraints) {
    throw new InvariantError(`template groups add up to ${selfSum} constraints, expected ${totals.constraints}`);
  }
  const share = (n) => totals.nonLinear === 0 ? 0 : Math.round(n / totals.nonLinear * 1e3) / 10;
  for (const r of rows) {
    r.percent = share(r.nonLinear);
    r.selfPercent = share(r.selfNonLinear);
  }
  return rows.sort((a, b) => b.nonLinear - a.nonLinear || b.cumulative - a.cumulative || (a.template < b.template ? -1 : a.template > b.template ? 1 : 0) || (a.templateId ?? -1) - (b.templateId ?? -1));
}

// ../core/dist/tree/index.js
function newNode(path, depth, templateId) {
  return { path, depth, templateId, self: 0, selfNonLinear: 0, cumulative: 0, cumulativeNonLinear: 0, children: [] };
}
function fold(node) {
  node.cumulative = node.self;
  node.cumulativeNonLinear = node.selfNonLinear;
  for (const child of node.children) {
    fold(child);
    node.cumulative += child.cumulative;
    node.cumulativeNonLinear += child.cumulativeNonLinear;
  }
  node.children.sort((a, b) => b.cumulative - a.cumulative || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
function buildTree(r1cs, index, owners) {
  const { nConstraints } = r1cs.header;
  if (owners.length !== nConstraints) {
    throw new InvariantError(`attribution covers ${owners.length} of ${nConstraints} constraints`);
  }
  const root = newNode(ROOT, 0, index.instances.get(ROOT)?.templateId ?? null);
  const nodes = /* @__PURE__ */ new Map([[ROOT, root]]);
  const ensure = (path) => {
    const known = nodes.get(path);
    if (known !== void 0)
      return known;
    const parent = ensure(parentPath(path));
    const node = newNode(path, parent.depth + 1, index.instances.get(path)?.templateId ?? null);
    nodes.set(path, node);
    parent.children.push(node);
    return node;
  };
  for (const path of index.instances.keys())
    ensure(path);
  for (let i = 0; i < nConstraints; i++) {
    const node = ensure(owners[i]);
    node.self++;
    if (!r1cs.isLinear(i))
      node.selfNonLinear++;
  }
  fold(root);
  if (root.cumulative !== nConstraints) {
    throw new InvariantError(`component counts add up to ${root.cumulative}, expected ${nConstraints}`);
  }
  return root;
}

// ../core/dist/breakdown/index.js
var MAX_NAME_ISSUES = 10;
function totalsOf(r1cs) {
  const h = r1cs.header;
  let linear = 0;
  for (let i = 0; i < h.nConstraints; i++)
    if (r1cs.isLinear(i))
      linear++;
  return {
    constraints: h.nConstraints,
    linear,
    nonLinear: h.nConstraints - linear,
    wires: h.nWires,
    publicOutputs: h.nPubOut,
    publicInputs: h.nPubIn,
    privateInputs: h.nPrvIn,
    labels: h.nLabels
  };
}
async function analyzeCircuit(opts) {
  const compiled = await compileCircuit(opts);
  const r1cs = parseR1cs(compiled.r1cs);
  const sym = parseSym(compiled.sym);
  checkSymMatchesR1cs(r1cs, sym);
  const index = buildComponentIndex(sym);
  const tree = buildTree(r1cs, index, attributeConstraints(r1cs, index));
  const { names, issues } = resolveTemplateNames(index, await scanSource(opts.source, opts.includeDirs));
  return {
    source: resolve3(opts.source),
    optimization: compiled.optimization,
    circomVersion: compiled.circomVersion,
    totals: totalsOf(r1cs),
    tree,
    warnings: compiled.warnings,
    templateNames: names,
    templateNameIssues: issues.slice(0, MAX_NAME_ISSUES)
  };
}

// ../core/dist/cost/index.js
var MEASURED = {
  snarkjs: "0.7.6",
  solc: "0.8.30",
  optimizerRuns: 200,
  evm: "prague",
  publicSignals: { min: 1, max: 32 }
};
var ASSUMPTIONS = [
  `snarkjs ${MEASURED.snarkjs} Solidity verifier, solc ${MEASURED.solc} (optimizer, ${MEASURED.optimizerRuns} runs), EVM ${MEASURED.evm}; BN254 precompiles at EIP-1108 prices`,
  "gas of a contract's external call to an already deployed verifier's verifyProof (cold account access and call overhead included; transaction base cost and outer calldata excluded)",
  "verifier gas depends on the proof system and the number of public signals, not on the constraint count",
  `measured for ${MEASURED.publicSignals.min}\u2013${MEASURED.publicSignals.max} public signals; other counts extrapolate the linear fit`,
  "the range covers every measured proof, including a control circuit with 1000 extra constraints"
];

// ../core/dist/diff/index.js
import { realpath as realpath3 } from "fs/promises";
import { resolve as resolve5, sep as sep3 } from "path";

// ../core/dist/git/index.js
import { execFile as execFile2 } from "child_process";
import { mkdir, mkdtemp as mkdtemp2, realpath as realpath2, rm as rm2, stat as stat3, unlink } from "fs/promises";
import { tmpdir as tmpdir2 } from "os";
import { basename as basename2, dirname as dirname2, isAbsolute as isAbsolute2, join as join2, relative, resolve as resolve4, sep as sep2 } from "path";
function run2(bin, args) {
  return new Promise((resolvePromise, reject) => {
    execFile2(bin, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err === null)
        return resolvePromise({ code: 0, stdout, stderr });
      if (typeof err.code === "number")
        return resolvePromise({ code: err.code, stdout, stderr });
      if (err.code === "ENOENT")
        return reject(new GitRefError(`${bin} was not found on PATH; it is needed for --ref`));
      reject(err);
    });
  });
}
function isInside(root, path) {
  const rel = relative(root, path);
  return rel === "" || !rel.startsWith("..") && !isAbsolute2(rel);
}
async function exists(path) {
  try {
    await stat3(path);
    return true;
  } catch (err) {
    if (err.code === "ENOENT")
      return false;
    throw err;
  }
}
async function extractCommit(repo, commit, dest, scratch, prefix) {
  const tarball = join2(scratch, "tree.tar");
  const archive = await run2("git", ["-C", repo, "archive", "--format=tar", "-o", tarball, commit]);
  if (archive.code !== 0)
    throw new GitRefError(`git archive failed for ${commit}: ${archive.stderr.trim()}`);
  const untar = await run2("tar", ["-xf", tarball, "-C", dest]);
  await unlink(tarball);
  if (untar.code !== 0)
    throw new GitRefError(`could not extract ${commit}: ${untar.stderr.trim()}`);
  const listing = await run2("git", ["-C", repo, "ls-tree", "-r", "-z", commit]);
  if (listing.code !== 0)
    throw new GitRefError(`git ls-tree failed for ${commit}: ${listing.stderr.trim()}`);
  for (const entry of listing.stdout.split("\0")) {
    const tab = entry.indexOf("	");
    if (tab < 0)
      continue;
    const [mode, , gitlink] = entry.slice(0, tab).split(" ");
    if (mode !== "160000")
      continue;
    const path = entry.slice(tab + 1);
    const name = prefix + path;
    const checkout = join2(repo, ...path.split("/"));
    const top = await exists(checkout) ? await run2("git", ["-C", checkout, "rev-parse", "--show-toplevel"]) : void 0;
    if (top === void 0 || top.code !== 0 || await realpath2(top.stdout.trim()) !== await realpath2(checkout)) {
      throw new GitRefError(`submodule ${name} is not checked out, so its files at this ref are unavailable; run "git submodule update --init", or diff two files instead of using --ref`);
    }
    const has = await run2("git", ["-C", checkout, "cat-file", "-e", `${gitlink}^{commit}`]);
    if (has.code !== 0) {
      throw new GitRefError(`submodule ${name} needs commit ${gitlink.slice(0, 12)}, which its checkout does not have; run "git submodule update --init" or fetch it`);
    }
    const target = join2(dest, ...path.split("/"));
    await mkdir(target, { recursive: true });
    await extractCommit(checkout, gitlink, target, scratch, `${name}/`);
  }
}
async function materializeAtRef(opts) {
  const { ref } = opts;
  if (ref === "" || ref.startsWith("-"))
    throw new GitRefError(`invalid git ref "${ref}"`);
  const absolute = resolve4(opts.source);
  let dir;
  try {
    dir = await realpath2(dirname2(absolute));
  } catch (err) {
    throw new GitRefError(`cannot resolve ${dirname2(absolute)}: ${err.message}`);
  }
  const file = join2(dir, basename2(absolute));
  const top = await run2("git", ["-C", dir, "rev-parse", "--show-toplevel"]);
  if (top.code !== 0)
    throw new GitRefError(`${file} is not inside a git repository`);
  const root = await realpath2(top.stdout.trim());
  const rel = relative(root, file).split(sep2).join("/");
  const commit = await run2("git", ["-C", root, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  if (commit.code !== 0)
    throw new GitRefError(`unknown git ref "${ref}"`);
  const sha = commit.stdout.trim();
  const present = await run2("git", ["-C", root, "cat-file", "-e", `${sha}:${rel}`]);
  if (present.code !== 0)
    throw new GitRefError(`${rel} does not exist at ${ref}`);
  let tmp;
  try {
    tmp = await mkdtemp2(join2(tmpdir2(), "circom-lens-ref-"));
  } catch (err) {
    throw new CircomLensError(`could not create a temporary directory in ${tmpdir2()}: ${err.message}`);
  }
  const cleanup = () => rm2(tmp, { recursive: true, force: true });
  try {
    const tree = join2(tmp, "tree");
    await mkdir(tree);
    await extractCommit(root, sha, tree, tmp, "");
    const includeDirs = [];
    for (const d of opts.includeDirs ?? []) {
      const abs = resolve4(d);
      const real = await exists(abs) ? await realpath2(abs) : abs;
      const mapped = join2(tree, relative(root, real));
      includeDirs.push(isInside(root, real) && await exists(mapped) ? mapped : abs);
    }
    return { tree, source: join2(tree, ...rel.split("/")), includeDirs, label: `${rel}@${ref}`, repo: root, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

// ../core/dist/diff/index.js
function childKeys(children) {
  const parts = children.map((c) => {
    const segment = c.path.slice(c.path.lastIndexOf(".") + 1);
    const bracket = segment.indexOf("[");
    const variable = bracket < 0 ? segment : segment.slice(0, bracket);
    return { segment, variable, suffix: bracket < 0 ? "" : segment.slice(bracket), anon: parseAnonymous(variable) };
  });
  const ordinal = /* @__PURE__ */ new Map();
  const byTemplate = /* @__PURE__ */ new Map();
  for (const p of parts) {
    if (p.anon === null)
      continue;
    const list2 = byTemplate.get(p.anon.template) ?? [];
    if (!list2.some((x) => x.variable === p.variable))
      list2.push({ variable: p.variable, ...p.anon });
    byTemplate.set(p.anon.template, list2);
  }
  for (const list2 of byTemplate.values()) {
    list2.sort((a, b) => a.line - b.line || a.offset - b.offset);
    list2.forEach((x, k) => {
      ordinal.set(x.variable, k);
    });
  }
  return parts.map((p) => p.anon === null ? p.segment : `${p.anon.template}#anon${ordinal.get(p.variable)}${p.suffix}`);
}
function instanceEntries(tree) {
  const out = /* @__PURE__ */ new Map();
  const visit = (n, key) => {
    out.set(key, {
      display: n.path,
      depth: n.depth,
      side: { instances: 1, self: n.self, cumulative: n.cumulative, nonLinear: n.cumulativeNonLinear }
    });
    const keys = childKeys(n.children);
    n.children.forEach((c, i) => {
      visit(c, `${key}.${keys[i]}`);
    });
  };
  visit(tree, tree.path);
  return out;
}
function templateEntries(analysis) {
  const out = /* @__PURE__ */ new Map();
  for (const r of groupTemplates(analysis, "name")) {
    out.set(r.template, {
      display: r.template,
      depth: null,
      side: { instances: r.instances, self: r.self, cumulative: r.cumulative, nonLinear: r.nonLinear }
    });
  }
  return out;
}
function sameSide(a, b) {
  return a.instances === b.instances && a.self === b.self && a.cumulative === b.cumulative && a.nonLinear === b.nonLinear;
}
function signed(n) {
  return n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0";
}
function percentOf(delta, before) {
  return before === 0 ? null : Math.round(delta / before * 1e3) / 10;
}
function change(label, before, after) {
  const p = percentOf(after - before, before);
  const pct = p === null ? "" : `, ${signed(p)}%`;
  return `${label} ${before} \u2192 ${after} (${signed(after - before)}${pct})`;
}
function byRank(a, b) {
  return Math.abs(b.deltaNonLinear) - Math.abs(a.deltaNonLinear) || Math.abs(b.delta) - Math.abs(a.delta) || (a.depth ?? Infinity) - (b.depth ?? Infinity) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}
function diffAnalyses(before, after, opts = {}) {
  const topN = opts.topN ?? 15;
  const maxDepth = opts.maxDepth ?? 3;
  const groupBy = opts.groupBy ?? "instance";
  if (!Number.isInteger(topN) || topN < 1)
    throw new RangeError(`topN must be an integer >= 1, got ${topN}`);
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError(`maxDepth must be an integer >= 0, got ${maxDepth}`);
  }
  if (before.optimization !== after.optimization) {
    throw new CircomLensError(`cannot diff an ${before.optimization} analysis against an ${after.optimization} analysis; compile both at the same level`);
  }
  const entries = (a2) => groupBy === "template" ? templateEntries(a2) : instanceEntries(a2.tree);
  const b = entries(before);
  const a = entries(after);
  const changed2 = [];
  for (const key of /* @__PURE__ */ new Set([...b.keys(), ...a.keys()])) {
    const pre = b.get(key);
    const post = a.get(key);
    if (pre !== void 0 && post !== void 0 && sameSide(pre.side, post.side))
      continue;
    const status = pre === void 0 ? "added" : post === void 0 ? "removed" : "changed";
    changed2.push({
      key: (post ?? pre).display,
      depth: (post ?? pre).depth,
      status,
      before: pre?.side ?? null,
      after: post?.side ?? null,
      deltaNonLinear: (post?.side.nonLinear ?? 0) - (pre?.side.nonLinear ?? 0),
      delta: (post?.side.cumulative ?? 0) - (pre?.side.cumulative ?? 0)
    });
  }
  changed2.sort(byRank);
  const rows = changed2.filter((r) => r.depth === null || r.depth <= maxDepth).slice(0, topN);
  const bt = before.totals;
  const at = after.totals;
  const opt = before.optimization;
  let summary;
  if (changed2.length === 0) {
    summary = `no constraint changes (${bt.nonLinear} non-linear, ${bt.constraints} total) at ${opt}`;
  } else {
    const rootKeys = /* @__PURE__ */ new Set(["main"]);
    if (groupBy === "template") {
      for (const x of [before, after])
        rootKeys.add(templateLabel(x, x.tree.templateId));
    }
    const top = changed2.find((r) => !rootKeys.has(r.key)) ?? changed2[0];
    const what = top.deltaNonLinear !== 0 ? `${signed(top.deltaNonLinear)} non-linear` : `${signed(top.delta)} total`;
    summary = `${change("non-linear", bt.nonLinear, at.nonLinear)}; ${change("total", bt.constraints, at.constraints)} at ${opt}; biggest change: ${top.key} (${what})`;
  }
  return {
    summary: `${summary} [heuristic attribution]`,
    attribution: "heuristic",
    optimization: opt,
    groupBy,
    before: { source: before.source, totals: bt },
    after: { source: after.source, totals: at },
    totalDelta: {
      constraints: at.constraints - bt.constraints,
      nonLinear: at.nonLinear - bt.nonLinear,
      constraintsPercent: percentOf(at.constraints - bt.constraints, bt.constraints),
      nonLinearPercent: percentOf(at.nonLinear - bt.nonLinear, bt.nonLinear)
    },
    rows,
    truncated: changed2.length > rows.length,
    omittedRows: changed2.length - rows.length,
    templateNameIssues: groupBy === "template" ? [.../* @__PURE__ */ new Set([...before.templateNameIssues, ...after.templateNameIssues])].slice(0, 10) : []
  };
}
async function compareCircuits(opts) {
  const optimization = opts.optimization ?? "O0";
  const includeDirs = opts.includeDirs ?? [];
  const base = {
    optimization,
    env: opts.env ?? process.env,
    ...opts.timeoutMs === void 0 ? {} : { timeoutMs: opts.timeoutMs }
  };
  const diffOpts = {};
  if (opts.topN !== void 0)
    diffOpts.topN = opts.topN;
  if (opts.maxDepth !== void 0)
    diffOpts.maxDepth = opts.maxDepth;
  if (opts.groupBy !== void 0)
    diffOpts.groupBy = opts.groupBy;
  const after = await analyzeCircuit({ ...base, source: opts.after, includeDirs });
  if (opts.gitRef === void 0) {
    const before = await analyzeCircuit({ ...base, source: opts.before, includeDirs });
    return diffAnalyses(before, after, diffOpts);
  }
  const old = await materializeAtRef({ source: opts.after, ref: opts.gitRef, includeDirs });
  try {
    const realTree = await realpath3(old.tree);
    const unmap = (text) => [old.tree, realTree].reduce((t, dir) => t.split(`${dir}${sep3}`).join(`${opts.gitRef}:`), text);
    let before;
    try {
      const source = await realpath3(old.source).catch((err) => {
        throw new GitRefError(`${old.label} cannot be resolved (a dangling symlink?): ${err.message}`);
      });
      if (opts.checkBefore !== void 0)
        await opts.checkBefore({ ...old, source });
      before = await analyzeCircuit({ ...base, source, includeDirs: old.includeDirs });
    } catch (err) {
      if (err instanceof CompileError) {
        const diagnostics = err.diagnostics.map((d) => ({ ...d, file: d.file === null ? null : unmap(d.file) }));
        throw new CompileError(unmap(err.message), diagnostics);
      }
      if (err instanceof CircomLensError)
        err.message = unmap(err.message);
      throw err;
    }
    return diffAnalyses({ ...before, source: old.label }, { ...after, source: resolve5(opts.after) }, diffOpts);
  } finally {
    await old.cleanup();
  }
}

// ../core/dist/flame/index.js
import { basename as basename3 } from "path";

// src/circom.ts
import { execFile as execFile3 } from "child_process";
import { createHash } from "crypto";
import { chmod, mkdir as mkdir2, rm as rm3, writeFile } from "fs/promises";
import { tmpdir as tmpdir3 } from "os";
import { join as join3 } from "path";
import { promisify } from "util";
var CIRCOM_VERSION = "v2.2.3";
var CIRCOM_URL = `https://github.com/iden3/circom/releases/download/${CIRCOM_VERSION}/circom-linux-amd64`;
var CIRCOM_SHA256 = "85342c7ff332d948df7c0c50ecf201e6129349aef550ce873f3c811b79fe53a3";
var INSTALL_HELP = "install circom (https://docs.circom.io/getting-started/installation/) in an earlier step, or set CIRCOM_PATH";
async function onPath(env) {
  return promisify(execFile3)("circom", ["--version"], { env: { ...env } }).then(
    () => true,
    () => false
  );
}
async function ensureCircom(env, opts = {}) {
  const configured = env.CIRCOM_PATH;
  if (configured !== void 0 && configured !== "") return configured;
  if (await onPath(env)) return "circom";
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(`circom was not found; ${INSTALL_HELP}`);
  }
  const url = opts.url ?? CIRCOM_URL;
  const expected = opts.sha256 ?? CIRCOM_SHA256;
  const dir = opts.dir ?? join3(env.RUNNER_TEMP || tmpdir3(), "circom-lens-circom");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`downloading circom from ${url} failed: ${res.status}; ${INSTALL_HELP}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) {
    throw new Error(`circom download checksum mismatch (expected ${expected}, got ${actual}); ${INSTALL_HELP}`);
  }
  await mkdir2(dir, { recursive: true });
  const path = join3(dir, "circom");
  try {
    await writeFile(path, bytes);
    await chmod(path, 493);
  } catch (err) {
    await rm3(path, { force: true });
    throw err;
  }
  return path;
}

// src/comment.ts
var PER_PAGE = 100;
var MAX_PAGES = 10;
var FORK_REASON = "the token cannot write comments (a pull request from a fork?); the report is in the job summary";
var WriteRefused = class extends Error {
  constructor(status) {
    super(`write refused: ${status}`);
    this.status = status;
  }
  status;
};
async function upsertComment(opts) {
  const { owner, repo, number } = opts.pr;
  const call = async (method, path, body) => {
    const res = await fetch(`${opts.apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "circom-lens-action",
        ...body === void 0 ? {} : { "Content-Type": "application/json" }
      },
      ...body === void 0 ? {} : { body: JSON.stringify(body) }
    });
    if (!res.ok) {
      if (method !== "GET" && (res.status === 403 || res.status === 404)) throw new WriteRefused(res.status);
      const text = (await res.text()).slice(0, 200);
      throw new Error(`GitHub API ${method} ${path} failed: ${res.status} ${text}`);
    }
    return await res.json();
  };
  let self;
  try {
    self = (await call("GET", "/user")).login;
  } catch {
    self = null;
  }
  const isMine = (user) => self !== null ? user?.login === self : user?.type === "Bot";
  let existing = null;
  for (let page = 1; page <= MAX_PAGES && existing === null; page++) {
    const comments = await call(
      "GET",
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=${PER_PAGE}&page=${page}`
    );
    existing = comments.find((c) => (c.body ?? "").startsWith(opts.marker) && isMine(c.user))?.id ?? null;
    if (comments.length < PER_PAGE) break;
  }
  try {
    if (existing !== null) {
      try {
        const c2 = await call("PATCH", `/repos/${owner}/${repo}/issues/comments/${existing}`, { body: opts.body });
        return { kind: "updated", url: c2.html_url };
      } catch (err) {
        if (!(err instanceof WriteRefused && err.status === 404)) throw err;
      }
    }
    const c = await call("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, { body: opts.body });
    return { kind: "created", url: c.html_url };
  } catch (err) {
    if (err instanceof WriteRefused) return { kind: "skipped", reason: FORK_REASON };
    throw err;
  }
}

// src/inputs.ts
var InputError = class extends Error {
  name = "InputError";
};
var MAX_CIRCUITS = 20;
function raw(env, name) {
  return (env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`] ?? "").trim();
}
function list(env, name) {
  return raw(env, name).split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}
function oneOf(env, name, values, fallback) {
  const value = raw(env, name);
  if (value === "") return fallback;
  if (!values.includes(value)) {
    throw new InputError(`${name} must be one of ${values.join(", ")}, got "${value}"`);
  }
  return value;
}
function readInputs(env) {
  const circuits = list(env, "circuits");
  if (circuits.length === 0) throw new InputError("circuits: list at least one .circom file");
  if (circuits.length > MAX_CIRCUITS) {
    throw new InputError(`circuits: at most ${MAX_CIRCUITS} files, got ${circuits.length}`);
  }
  const topRaw = raw(env, "top") || "10";
  const top = Number(topRaw);
  if (!/^\d+$/.test(topRaw) || top < 1 || top > 50) throw new InputError(`top must be an integer from 1 to 50, got "${topRaw}"`);
  const commentRaw = (raw(env, "comment") || "true").toLowerCase();
  if (commentRaw !== "true" && commentRaw !== "false") {
    throw new InputError(`comment must be true or false, got "${raw(env, "comment")}"`);
  }
  const commentId = raw(env, "comment-id");
  if (!/^[A-Za-z0-9._-]{0,64}$/.test(commentId)) {
    throw new InputError(`comment-id may use only letters, digits, ".", "_" and "-" (at most 64), got "${commentId}"`);
  }
  const failRaw = raw(env, "fail-on-increase-percent");
  let failOnIncreasePercent = null;
  if (failRaw !== "") {
    failOnIncreasePercent = Number(failRaw);
    if (!Number.isFinite(failOnIncreasePercent) || failOnIncreasePercent < 0) {
      throw new InputError(`fail-on-increase-percent must be a number >= 0, got "${failRaw}"`);
    }
  }
  const baseRef = raw(env, "base-ref");
  if (baseRef.startsWith("-")) throw new InputError(`base-ref must be a commit SHA or a ref name, got "${baseRef}"`);
  return {
    circuits,
    includeDirs: list(env, "include-dirs"),
    optimization: oneOf(env, "optimization", ["O0", "O1", "O2"], "O0"),
    groupBy: oneOf(env, "group-by", ["template", "instance"], "template"),
    top,
    baseRef: baseRef === "" ? null : baseRef,
    comment: commentRaw === "true",
    commentId,
    failOnIncreasePercent,
    token: raw(env, "github-token")
  };
}

// src/markdown.ts
var MARKER_PREFIX = "<!-- circom-lens-action";
function marker(commentId) {
  return commentId === "" ? `${MARKER_PREFIX} -->` : `${MARKER_PREFIX}:${commentId} -->`;
}
function escapeText(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("`", "&#96;").replaceAll("|", "\\|").replace(/\s*[\r\n]+\s*/g, " ");
}
function code(text) {
  return `<code>${escapeText(text)}</code>`;
}
function signed2(n) {
  return n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0";
}
function percent(p) {
  if (p === null) return "";
  return `, ${p > 0 ? "+" : p < 0 ? "\u2212" : ""}${Math.abs(p).toFixed(1)}%`;
}
function change2(label, before, after, delta, p) {
  return `${label} ${before} \u2192 ${after} (${signed2(delta)}${percent(p)})`;
}
function changed(diff) {
  return diff.rows.length > 0 || diff.totalDelta.constraints !== 0 || diff.totalDelta.nonLinear !== 0;
}
function sizes(t) {
  return `${t.nonLinear} non-linear, ${t.constraints} total`;
}
function block(report) {
  if (report.kind === "error") return `- \u26A0\uFE0F ${code(report.path)}: could not analyze: ${escapeText(report.message)}`;
  if (report.kind === "new") return `- ${code(report.path)}: new circuit (${sizes(report.totals)})`;
  const { diff } = report;
  if (!changed(diff)) return `- ${code(report.path)}: no change (${sizes(diff.after.totals)})`;
  const { before, after, totalDelta } = diff;
  const headline = `${change2("non-linear", before.totals.nonLinear, after.totals.nonLinear, totalDelta.nonLinear, totalDelta.nonLinearPercent)}; ` + change2("total", before.totals.constraints, after.totals.constraints, totalDelta.constraints, totalDelta.constraintsPercent);
  const lines = [`<details><summary>${code(report.path)}: ${headline}</summary>`, ""];
  if (diff.rows.length > 0) {
    lines.push(
      `| ${diff.groupBy === "template" ? "template" : "component"} | NL before | NL after | \u0394 NL | \u0394 total | status |`,
      "|---|--:|--:|--:|--:|---|"
    );
    for (const r of diff.rows) {
      const nl = (s) => s === null ? "-" : String(s.nonLinear);
      const status = r.status === "changed" ? "" : r.status;
      lines.push(
        `| ${escapeText(r.key)} | ${nl(r.before)} | ${nl(r.after)} | ${signed2(r.deltaNonLinear)} | ${signed2(r.delta)} | ${status} |`
      );
    }
    lines.push("");
  }
  if (diff.truncated) lines.push(`${diff.omittedRows} more changed rows not shown.`, "");
  lines.push("</details>");
  return lines.join("\n");
}
function renderReport(reports, opts) {
  const maxLength = opts.maxLength ?? 6e4;
  const head = `${marker(opts.commentId)}
### circom-lens: constraint changes
`;
  const footer = `<sub>Compared ${opts.baseSha.slice(0, 7)} \u2192 ${opts.headSha.slice(0, 7)} at ${opts.optimization}. Non-linear constraints drive proving cost. Attribution of constraints to templates is heuristic. Made with [circom-lens](https://github.com/Furkanaydn44/circom-lens).</sub>
`;
  const blocks = reports.map(block);
  const assemble = (shown, note) => {
    let body = "";
    blocks.slice(0, shown).forEach((b, i) => {
      if (i > 0) body += b.startsWith("- ") && blocks[i - 1].startsWith("- ") ? "\n" : "\n\n";
      body += b;
    });
    return `${head}
${body}
${note}
${footer}`;
  };
  let text = assemble(blocks.length, "");
  for (let shown = blocks.length - 1; text.length > maxLength && shown >= 0; shown--) {
    const note = `
_Report truncated (${blocks.length - shown} circuits not shown; see the job summary)._
`;
    text = assemble(shown, note);
  }
  return text;
}

// src/run.ts
var exec = promisify2(execFile4);
async function git(cwd, ...args) {
  const { stdout } = await exec("git", ["-C", cwd, ...args]);
  return stdout.trim();
}
var succeeds = (p) => p.then(
  () => true,
  () => false
);
async function baseCommit(workspace, ref) {
  const verify = (r) => git(workspace, "rev-parse", "--verify", "--quiet", `${r}^{commit}`).catch(() => "");
  for (const candidate of [ref, `origin/${ref}`]) {
    const sha2 = await verify(candidate);
    if (sha2) return sha2;
  }
  const shallow = await git(workspace, "rev-parse", "--is-shallow-repository") === "true";
  try {
    await git(workspace, "fetch", "--no-tags", ...shallow ? ["--depth=1"] : [], "--end-of-options", "origin", ref);
  } catch (err) {
    const reason = String(err.stderr ?? "").trim() || err.message;
    throw new Error(
      `cannot fetch the base commit ${ref}: ${reason}; use a commit SHA or origin/<branch> as base-ref, or actions/checkout with fetch-depth: 0`
    );
  }
  const sha = await verify("FETCH_HEAD");
  if (sha) return sha;
  throw new Error(`cannot fetch the base commit ${ref}; use actions/checkout with fetch-depth: 0`);
}
async function run3(env, io = { log: (l) => console.log(l) }) {
  const inputs = readInputs(env);
  const workspace = resolve6(env.GITHUB_WORKSPACE || process.cwd());
  const pr = await readPullRequest(env);
  const baseRef = inputs.baseRef ?? pr?.baseSha;
  if (baseRef === void 0) throw new Error("not a pull_request event; set the base-ref input");
  const base = await baseCommit(workspace, baseRef);
  const head = pr?.headSha ?? await git(workspace, "rev-parse", "HEAD");
  const circom = await ensureCircom(env);
  const circomEnv = { ...env, CIRCOM_PATH: circom };
  const includeDirs = inputs.includeDirs.map((d) => resolve6(workspace, d));
  const workspaceReal = await realpath4(workspace);
  const inside = (root, p) => {
    const rel = relative2(root, p);
    return !(rel === ".." || rel.startsWith(`..${sep4}`) || isAbsolute3(rel));
  };
  async function locate(path) {
    const resolved = resolve6(workspace, path);
    if (!inside(workspace, resolved)) return { error: "the path is outside the workspace" };
    let absolute;
    try {
      absolute = await realpath4(resolved);
    } catch (err) {
      const code2 = err.code;
      return { error: code2 === "ENOENT" || code2 === "ENOTDIR" ? "the file does not exist" : `cannot read the file (${code2})` };
    }
    if (!inside(workspaceReal, absolute)) return { error: "the path is outside the workspace" };
    let top;
    try {
      top = await git(dirname3(absolute), "rev-parse", "--show-toplevel");
    } catch {
      return { error: "the file is not in a git repository" };
    }
    if (!await succeeds(git(top, "cat-file", "-e", `${base}^{commit}`))) {
      return { error: "the base commit is not in the repository that contains this file (git submodules are not supported)" };
    }
    const inRepo = relative2(top, absolute).split(sep4).join("/");
    try {
      const listed = await git(top, "ls-tree", "--name-only", base, "--", inRepo);
      return { absolute, top, isNew: listed === "" };
    } catch (err) {
      return { error: `git cannot read the file at the base commit: ${String(err.stderr ?? err).trim()}` };
    }
  }
  const reports = [];
  for (const path of inputs.circuits) {
    const where = await locate(path);
    if ("error" in where) {
      reports.push({ path, kind: "error", message: where.error });
      continue;
    }
    try {
      if (where.isNew) {
        const analysis = await analyzeCircuit({
          source: where.absolute,
          includeDirs,
          optimization: inputs.optimization,
          env: circomEnv
        });
        reports.push({ path, kind: "new", totals: analysis.totals });
        continue;
      }
      const diff = await compareCircuits({
        after: where.absolute,
        gitRef: base,
        includeDirs,
        optimization: inputs.optimization,
        groupBy: inputs.groupBy,
        topN: inputs.top,
        env: circomEnv
      });
      reports.push({ path, kind: "diff", diff });
    } catch (err) {
      if (!(err instanceof CircomLensError)) throw err;
      reports.push({ path, kind: "error", message: err.message });
    }
  }
  const problems = [];
  let maxPercent = null;
  for (const r of reports) {
    if (r.kind === "error") problems.push(`${r.path}: ${r.message}`);
    if (r.kind !== "diff") continue;
    const p = r.diff.totalDelta.nonLinearPercent;
    if (p === null) {
      if (inputs.failOnIncreasePercent !== null && r.diff.totalDelta.nonLinear > 0) {
        problems.push(
          `${r.path}: non-linear constraints grew from 0 to ${r.diff.totalDelta.nonLinear}, exceeding the configured growth threshold`
        );
      }
      continue;
    }
    maxPercent = maxPercent === null ? p : Math.max(maxPercent, p);
    if (inputs.failOnIncreasePercent !== null && p > inputs.failOnIncreasePercent) {
      problems.push(`${r.path}: non-linear constraints grew by ${p.toFixed(1)}%, more than ${inputs.failOnIncreasePercent}%`);
    }
  }
  const renderOpts = { commentId: inputs.commentId, baseSha: base, headSha: head, optimization: inputs.optimization };
  const markdown = renderReport(reports, renderOpts);
  await appendSummary(env, renderReport(reports, { ...renderOpts, maxLength: 1e6 }));
  await setOutput(env, "report", markdown);
  await setOutput(env, "max-non-linear-percent", maxPercent === null ? "" : String(maxPercent));
  if (inputs.comment && pr !== null) {
    if (inputs.token === "") {
      io.log(workflowCommand("warning", "no github-token; the report is only in the job summary"));
    } else {
      try {
        const outcome = await upsertComment({
          apiUrl: env.GITHUB_API_URL || "https://api.github.com",
          token: inputs.token,
          pr,
          body: markdown,
          marker: marker(inputs.commentId)
        });
        io.log(
          outcome.kind === "skipped" ? workflowCommand("warning", outcome.reason) : `circom-lens: comment ${outcome.kind}: ${outcome.url}`
        );
      } catch (err) {
        io.log(workflowCommand("warning", `could not post the comment: ${err.message}; the report is in the job summary`));
      }
    }
  }
  for (const p of problems) io.log(workflowCommand("error", p));
  return { reports, failed: problems.length > 0, markdown };
}

// src/main.ts
try {
  const result = await run3(process.env);
  if (result.failed) process.exitCode = 1;
} catch (err) {
  console.log(workflowCommand("error", `circom-lens: ${err.message}`));
  process.exitCode = 1;
}
