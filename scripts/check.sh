#!/bin/sh
# Every check at once: types, worker tests, panel tests, manifest.
out=$(mktemp -d)
npx tsc --noEmit -p . > "$out/types" 2>&1 & a=$!
orca plugin test . > "$out/worker" 2>&1 & b=$!
node --test test/panel.mjs > "$out/panel" 2>&1 & c=$!
orca plugin validate . > "$out/manifest" 2>&1 & d=$!
code=0
for each in "$a types" "$b worker" "$c panel" "$d manifest"; do
  set -- $each
  if wait "$1"; then echo "ok   $2"; else echo "FAIL $2"; cat "$out/$2"; code=1; fi
done
grep -hE '^ℹ (pass|fail)' "$out/worker" "$out/panel"
exit $code
