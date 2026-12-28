#!/bin/sh
# TEMPORARY (BTN-2690): the whole browser suite, with the times of the finger's list.
: > probe.log
npm run test:browser -- "$@" > probe.out 2>&1
code=$?
grep -E '×|FINGER|FAIL|AssertionError|Test Files|Tests |Duration' probe.out | head -60 >> probe.log
npx tsx scripts/tmp-probe/emit.ts browser probe.log
exit $code
