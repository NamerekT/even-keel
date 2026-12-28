#!/bin/sh
# TEMPORARY (BTN-2690): the two rare failures over and over, with the view sized before a stream and without.
: > probe.log
for laid in yes no; do
  if [ "$laid" = no ]; then export PROBE_NO_LAID=1; fi
  for test in 'restart.test|tells the agent of the restart' 'pick.test|is never left a step behind'; do
    failed=0
    i=0
    while [ "$i" -lt 20 ]; do
      i=$((i + 1))
      npx vitest run --mode browser --maxWorkers=1 "src/browser/${test%%|*}.ts" -t "${test#*|}" > probe.out 2>&1 || {
        failed=$((failed + 1))
        grep -E 'AssertionError|Error:|^ *[-+] ' probe.out | head -4 > failure.log
      }
    done
    echo "laid=$laid ${test%%|*}: $failed of 20 failed" >> probe.log
    if [ -f failure.log ]; then cat failure.log >> probe.log; rm failure.log; fi
  done
done
npx tsx scripts/tmp-probe/emit.ts repeat probe.log
