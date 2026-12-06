#!/usr/bin/env bash
# Packs circom-lens and circom-lens-mcp, installs both tarballs into a clean
# project, and runs them: catches a bundle that only works inside the monorepo.
# Run after `npm run build`.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fail() { echo "pack-smoke: $*" >&2; exit 1; }

for pkg in cli mcp; do
  (cd "$repo/packages/$pkg" && npm pack --silent --pack-destination "$tmp" >/dev/null)
done
cli_tgz="$(ls "$tmp"/circom-lens-[0-9]*.tgz)"
mcp_tgz="$(ls "$tmp"/circom-lens-mcp-*.tgz)"

expected="package/LICENSE
package/README.md
package/dist/main.js
package/package.json"
for tgz in "$cli_tgz" "$mcp_tgz"; do
  files="$(tar -tzf "$tgz" | LC_ALL=C sort)"
  [ "$files" = "$expected" ] || fail "$(basename "$tgz") contains:
$files
expected:
$expected"
done

app="$tmp/app"
mkdir "$app"
cd "$app"
npm init -y >/dev/null
npm install --silent --no-audit --no-fund "$cli_tgz" "$mcp_tgz" >/dev/null

for name in circom-lens circom-lens-mcp; do
  if grep -q '@circom-lens/core' "node_modules/$name/package.json"; then
    fail "$name still depends on @circom-lens/core"
  fi
done

out="$(npx --no-install circom-lens cost --system groth16 --public-inputs 2)"
grep -q '^groth16 verifier ≈' <<<"$out" || fail "unexpected cost output: $out"
npx --no-install circom-lens --help >/dev/null || fail "circom-lens --help failed"

# The MCP server must answer an MCP handshake and list its tools; a crash after
# startup (for example a newer SDK or zod resolved by this clean install) fails here.
CIRCOM_LENS_ROOT="$app" node --input-type=module - "$app/node_modules/.bin/circom-lens-mcp" <<'NODE' || fail "circom-lens-mcp did not answer tools/list"
import { spawn } from "node:child_process";

const child = spawn(process.argv[2], [], { stdio: ["pipe", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (d) => (stderr += d));
const timer = setTimeout(() => done(`timed out; stderr: ${stderr}`), 10_000);
function done(error) {
  clearTimeout(timer);
  child.kill();
  if (error) {
    console.error(`pack-smoke: ${error}`);
    process.exit(1);
  }
}
child.on("exit", (code) => done(`server exited with ${code}; stderr: ${stderr}`));
let buffer = "";
child.stdout.on("data", (d) => {
  buffer += d;
  for (let i; (i = buffer.indexOf("\n")) >= 0; ) {
    const message = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    if (message.id === 1) {
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    } else if (message.id === 2) {
      const names = (message.result?.tools ?? []).map((t) => t.name);
      child.removeAllListeners("exit");
      done(names.includes("estimate_costs") ? undefined : `tools/list returned ${JSON.stringify(names)}`);
    }
  }
});
const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pack-smoke", version: "0" } },
});
NODE

echo "pack-smoke: ok"
