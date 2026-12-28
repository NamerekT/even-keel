#!/bin/sh
# TEMPORARY (BTN-2690): the two watch tests with what the code logged, then the other files that failed.
export PROBE_LOG="$PWD/probe.log"
: > "$PROBE_LOG"
npx vitest run --mode browser --maxWorkers=1 src/browser/watch.test.ts -t 'as on macOS|the wheel and the size' > probe.out 2>&1
grep -E '✓|×|Tests |AssertionError' probe.out | head -20 >> "$PROBE_LOG"
npx tsx scripts/tmp-probe/emit.ts watch "$PROBE_LOG"
unset PROBE_LOG
npm run test:browser -- --maxWorkers=1 watch.test web/src/mirror/frame.test sheet.test tab-shots.test > probe.out 2>&1
code=$?
grep -E '×|FAIL|AssertionError|Error:|^ *[-+] |❯ [a-z].*:[0-9]+:[0-9]+|Test Files|Tests |Duration' probe.out | head -120 > probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
exit $code
