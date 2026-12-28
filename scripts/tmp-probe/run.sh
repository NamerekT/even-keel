#!/bin/sh
# TEMPORARY (BTN-2690): which call makes the stream of a restored tab refused.
: > probe.log
export PROBE_LOG="$PWD/trace.log"
for variant in base see bounds retry; do
  export PROBE_VARIANT="$variant"
  failed=0
  i=0
  : > sample.log
  while [ "$i" -lt 20 ]; do
    i=$((i + 1))
    : > trace.log
    npx vitest run --mode browser --maxWorkers=1 src/browser/restart.test.ts -t 'tells the agent of the restart' > probe.out 2>&1 || {
      failed=$((failed + 1))
      cp trace.log sample.log
    }
    if [ "$variant" = retry ] && [ ! -s sample.log ] && grep -q refused trace.log; then cp trace.log sample.log; fi
  done
  echo "$variant: $failed of 20 failed" >> probe.log
  head -60 sample.log >> probe.log
done
npx tsx scripts/tmp-probe/emit.ts repeat probe.log
