#!/usr/bin/env bash
# Recompile the committed .r1cs/.sym fixtures. Run after changing a .circom
# file here or when moving to a new pinned circom version (see README).
set -euo pipefail
cd "$(dirname "$0")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
circom --version
for src in *.circom; do
  name="${src%.circom}"
  for opt in O0 O1 O2; do
    circom "$src" --r1cs --sym "--$opt" -o "$tmp" > /dev/null
    mv "$tmp/$name.r1cs" "$name.$opt.r1cs"
    mv "$tmp/$name.sym" "$name.$opt.sym"
  done
done
