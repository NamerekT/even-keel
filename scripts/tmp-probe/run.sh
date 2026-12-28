#!/bin/sh
# TEMPORARY (BTN-2690): the whole browser suite, its failures as annotations.
npm run test:browser -- --maxWorkers=1 > probe.out 2>&1
code=$?
grep -E '×|FAIL|AssertionError|Error:|^ *[-+] |❯ [a-z].*:[0-9]+:[0-9]+|Test Files|Tests |Duration' probe.out | head -120 > probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
exit $code
