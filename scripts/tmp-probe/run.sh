#!/bin/sh
# TEMPORARY (BTN-2690): the browser tests, their failures and totals as annotations.
npm run test:browser -- "$@" > probe.out 2>&1
code=$?
grep -E '×|FAIL|AssertionError|Error:|^ *[-+] |❯ [a-z].*:[0-9]+:[0-9]+|Test Files|Tests |Duration' probe.out | head -150 > probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
exit $code
