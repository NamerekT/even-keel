#!/bin/sh
# TEMPORARY (BTN-2690): the finger's list over and over.
: > probe.log
failed=0
i=0
while [ "$i" -lt 10 ]; do
  i=$((i + 1))
  npx vitest run --mode browser "$@" src/browser/picker.test.ts > probe.out 2>&1 || {
    failed=$((failed + 1))
    grep -E '×|FINGER|AssertionError' probe.out | head -12 >> probe.log
  }
done
echo "picker.test, repeated: $failed of 10 failed" >> probe.log
grep -E 'Test Files|Tests |Duration' probe.out >> probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
