#!/bin/sh
# TEMPORARY (BTN-2690): the once rare failure over and over, then the whole browser suite.
: > probe.log
failed=0
i=0
while [ "$i" -lt 20 ]; do
  i=$((i + 1))
  npx vitest run --mode browser --maxWorkers=1 src/browser/restart.test.ts -t 'tells the agent of the restart' > probe.out 2>&1 || failed=$((failed + 1))
done
echo "restart, repeated: $failed of 20 failed" >> probe.log
npm run test:browser -- "$@" > probe.out 2>&1
code=$?
grep -E '×|FAIL|AssertionError|Error:|^ *[-+] |❯ [a-z].*:[0-9]+:[0-9]+|Test Files|Tests |Duration' probe.out | head -120 >> probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
exit $code
