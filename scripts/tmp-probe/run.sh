#!/bin/sh
# TEMPORARY (BTN-2690): one test file, then what the code logged, as annotations.
name=$1
shift
export PROBE_LOG="$PWD/probe-$name.log"
: > "$PROBE_LOG"
npx vitest run --mode browser --maxWorkers=1 "$@" > "probe-$name.out" 2>&1
code=$?
grep -E '✓|✗|×|Tests |AssertionError' "probe-$name.out" | head -60 >> "$PROBE_LOG"
npx tsx scripts/tmp-probe/emit.ts "$name" "$PROBE_LOG"
echo "exit $code"
