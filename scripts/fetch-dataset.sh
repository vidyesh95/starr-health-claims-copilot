#!/usr/bin/env bash
# Downloads the claims pack into assets/dataset (git-ignored). Safe to re-run.
set -euo pipefail

name="1797832538736-starr_claims_v1"
url="https://d2ufls9ug2ki79.cloudfront.net/uploaded/${name}.zip"
root="$(cd "$(dirname "$0")/.." && pwd)"
base="$root/assets/dataset"
target="$base/$name"

check() {
  local dir="$1" claims policies
  claims=$(find "$dir/claims" -mindepth 1 -maxdepth 1 -type d -name 'CLM*' 2>/dev/null | wc -l | tr -d ' ')
  policies=$(find "$dir/policies" -maxdepth 1 -type f -name '*.pdf' 2>/dev/null | wc -l | tr -d ' ')
  if [[ "$claims" != 60 || "$policies" != 3 || ! -s "$dir/gold_set_20.json" || ! -s "$dir/claims_index.json" ]]; then
    echo "incomplete dataset in $dir: $claims claim folders (want 60), $policies policies (want 3), gold_set_20.json and claims_index.json required" >&2
    return 1
  fi
}

if [[ -d "$target" ]] && check "$target"; then
  echo "dataset already present: $target"
  exit 0
fi

mkdir -p "$base"
tmp="$(mktemp -d "$base/.fetch.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

echo "downloading $url"
curl --fail --location --retry 3 --silent --show-error --output "$tmp/pack.zip" "$url"
mkdir "$tmp/unpacked"
unzip -q "$tmp/pack.zip" -d "$tmp/unpacked"

# The archive may or may not wrap everything in one folder.
src="$tmp/unpacked"
[[ -d "$src/claims" ]] || src="$tmp/unpacked/$name"
check "$src"

rm -rf "$target"
mv "$src" "$target"
echo "dataset ready: $target"
