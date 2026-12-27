#!/usr/bin/env bash
# Round trip through a running stack with ENABLE_EVAL_HOOK=true:
# 10 identical POSTs at once, then poll until ready.
#   deploy/smoke.sh [base-url] [public-file-url]
set -euo pipefail
base=${1:-http://localhost}
file=${2:-https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf}
id="smoke-$(date +%s)"
body="{\"claim_id\":\"$id\",\"policy_number\":\"SMOKE\",\"files\":[\"$file\"],\"network\":true}"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

for i in $(seq 10); do
  curl -sS --fail -m 20 -H 'content-type: application/json' -d "$body" "$base/api/eval/claims" >"$out/$i" &
done
wait
echo "distinct responses from 10 POSTs: $(for f in "$out"/*; do cat "$f"; echo; done | sort | uniq -c)"

status_url=$(sed -E 's/.*"status_url":"([^"]+)".*/\1/' "$out/1")
[[ $status_url == http* ]] || status_url="$base$status_url"
for _ in $(seq 60); do
  result=$(curl -sS --fail -m 10 "$status_url")
  case $result in
    *'"status":"ready"'*) echo "$result"; exit 0 ;;
    *'"status":"failed"'*) echo "$result"; exit 1 ;;
  esac
  sleep 2
done
echo "timed out: $result"
exit 1
