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

# The MCP server prints its root on stderr at startup, then waits on stdin.
err="$tmp/mcp.err"
CIRCOM_LENS_ROOT="$app" npx --no-install circom-lens-mcp <&- 2>"$err" >/dev/null &
pid=$!
for _ in $(seq 50); do
  grep -q '^circom-lens-mcp: root ' "$err" && break
  sleep 0.1
done
kill "$pid" 2>/dev/null || true
grep -q '^circom-lens-mcp: root ' "$err" || fail "circom-lens-mcp did not start: $(cat "$err")"

echo "pack-smoke: ok"
