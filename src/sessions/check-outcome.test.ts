import { describe, expect, it } from 'vitest'
import { callEnd, checkOf, checkOutcome, type CallEnd, type CheckKind, type CheckOutcome } from './checks.js'

const scripts = {
  test: 'vitest run',
  typecheck: 'tsc -p tsconfig.json --noEmit && tsc -p web/tsconfig.json',
  lint: 'eslint .',
  verify: 'eslint . && tsc --noEmit && vitest run',
  loose: 'vitest run || true',
}

/** The outcome of each kind a command checks, from its raw output, as a transcript's reader and then the page take it. */
function outcomes(command: string, output: string, end: Partial<CallEnd> = {}): Partial<Record<CheckKind, CheckOutcome>> {
  const check = checkOf(command, { checks: [], scripts })!
  const ended = { ...callEnd(command, end.failed ?? false, output), ...end }
  return Object.fromEntries(check.kinds.map((kind) => [kind, checkOutcome(check, kind, ended)]))
}

const GREEN = ' Test Files  2 passed (2)\n      Tests  14 passed (14)\n   Duration  3.10s'
const RED = ' FAIL  src/a.test.ts > adds\n Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 13 passed (14)\n   Duration  3.10s'
const VERDICT = 'vitest: passed — 14315 passed, 3 skipped of 14318 tests in 1160 files in 465 s; report .temp/vitest-last.json'
const RED_VERDICT = 'FAIL src/a.test.ts > adds\nvitest: FAILED — 1 failed, 13 passed of 14 tests in 2 files; report .temp/vitest-last.json'
const HEAD = '> app@1.0.0 typecheck\n> tsc -p tsconfig.json --noEmit && tsc -p web/tsconfig.json\n'
const TS_ERROR = "src/a.ts(3,1): error TS2304: Cannot find name 'x'."
const NOISE = Array.from({ length: 80 }, (_, index) => `docs/file-${index}.md`).join('\n')

describe("checkOutcome: the command's own exit", () => {
  it('is running without an end, stopped by a stop', () => {
    const check = checkOf('npx vitest run', { checks: [] })!
    expect(checkOutcome(check, 'test', undefined)).toBe('running')
    expect(checkOutcome(check, 'test', { failed: false, stopped: true })).toBe('stopped')
  })

  it.each<[string, boolean, CheckOutcome]>([
    ['npx vitest run', true, 'failed'],
    ['cd x && npx vitest run', false, 'passed'],
    ['cd x && npx vitest run', true, 'failed'],
    ['npx vitest run > .temp/log 2>&1', false, 'passed'],
    ['cd x; npx vitest run', true, 'failed'],
    ['(cd x && npx vitest run)', true, 'failed'],
    ['time npx vitest run', true, 'failed'],
    ['npx vitest run || true', false, 'unknown'],
    ['npx vitest run; true', false, 'unknown'],
    ['npx vitest run & sleep 1', false, 'unknown'],
    ['! npx vitest run', false, 'unknown'],
    ['for i in 1 2 3; do npx vitest run; done', false, 'unknown'],
    ['git merge dev && npx vitest run', true, 'unknown'],
    ['npm run loose', false, 'unknown'],
  ])('%s, failed: %s', (command, failed, outcome) => {
    expect(outcomes(command, '', { failed })).toEqual({ test: outcome })
  })

  it('tells nothing when it is not known', () => {
    expect(outcomes('npx vitest run', '', { unsure: true })).toEqual({ test: 'unknown' })
    expect(outcomes('npx vitest run', GREEN, { unsure: true })).toEqual({ test: 'passed' })
  })

  it("is a plain check command's outcome", () => {
    const check = checkOf('./ci.sh | cat', { checks: ['./ci.sh | cat'] })!
    expect(checkOutcome(check, 'check', { failed: false })).toBe('passed')
    expect(checkOutcome(check, 'check', { failed: true })).toBe('failed')
  })
})

describe('checkOutcome: every way of a call, a green and a red run (BTN-2418)', () => {
  it.each<[string, string, string]>([
    ['npx vitest run 2>&1 | tail -30', GREEN, RED],
    ['npm test 2>&1 | tail -3', VERDICT, RED_VERDICT],
    ['npm exec -- vitest run 2>&1 | tail -3', VERDICT, RED_VERDICT],
    ['npx vitest run 2>&1 | grep -E "Tests|FAIL"', '      Tests  14 passed (14)', ' FAIL  src/a.test.ts > adds'],
    ['timeout 110 npx vitest run src/x 2>&1 | tail -5', GREEN, RED],
    ['npx vitest run 2>&1 | tail -5; ls docs', `${GREEN}\n${NOISE}`, `${RED}\n${NOISE}`],
    ['npx vitest run > .temp/log 2>&1; tail -4 .temp/log', GREEN, RED],
    ['OUT=$(npx vitest run 2>&1); echo "$OUT" | tail -3', GREEN, RED],
    ['for i in 1 2; do npx vitest run 2>&1 | tail -3; done', `${GREEN}\n${GREEN}`, `${GREEN}\n${RED}`],
    ['npm test > .temp/log 2>&1; echo "exit $?"', 'exit 0', 'exit 1'],
    ['npm test > .temp/log 2>&1; echo exit=$?; ls docs', `exit=0\n${NOISE}`, `exit=1\n${NOISE}`],
    ['cd x && npm test > .temp/log 2>&1\necho $?', '0', '1'],
    ['npx vitest run 2>&1 | grep Duration; echo "code ${PIPESTATUS[0]}"', ' Duration  3.10s\ncode 0', ' Duration  3.10s\ncode 1'],
    ['npm test | Select-Object -Last 3; "exit $LASTEXITCODE"', 'exit 0', 'exit 1'],
    ['(npm test > .temp/log 2>&1; echo "tests $?") & sleep 1; wait', 'tests 0', 'tests 1'],
  ])('tests: %s', (command, green, red) => {
    expect(outcomes(command, green)).toEqual({ test: 'passed' })
    expect(outcomes(command, red)).toEqual({ test: 'failed' })
  })

  it.each<[string, string, string]>([
    ['npm run typecheck 2>&1 | tail -5', HEAD, `${HEAD}\n${TS_ERROR}`],
    ['npm run -s typecheck | head -20; git status --short', ' M src/a.ts', `${TS_ERROR}\n M src/a.ts`],
    ['(npm run typecheck 2>&1 | tail -5) & sleep 1; wait', HEAD, `${HEAD}\n${TS_ERROR}`],
    ['npm run typecheck 2>&1 | tee .temp/log | tail -3; ls', HEAD, `${HEAD}\n${TS_ERROR}`],
    ['npm run typecheck > .temp/log 2>&1; echo tc $?', 'tc 0', 'tc 2'],
    ['npm --prefix desktop run typecheck > .temp/log; echo tc $?', 'tc 0', 'tc 2'],
  ])('types: %s', (command, green, red) => {
    expect(outcomes(command, green)).toEqual({ types: 'passed' })
    expect(outcomes(command, red)).toEqual({ types: 'failed' })
  })

  it('eslint', () => {
    const command = 'npx eslint src 2>&1 | tail -8; ls'
    expect(outcomes(command, '')).toEqual({ lint: 'passed' })
    expect(outcomes(command, 'src/a.ts\n  3:1  error  Missing semicolon  semi\n\n✖ 1 problem (1 error, 0 warnings)')).toEqual({ lint: 'failed' })
  })

  it.each<[string, string, CheckOutcome]>([
    ['cargo test | tail', 'test result: FAILED. 3 passed; 1 failed', 'failed'],
    ['pytest | tail', '==== 3 failed, 10 passed in 2.1s ====', 'failed'],
    ['dotnet test | tail', 'Failed!  - Failed: 1, Passed: 9', 'failed'],
    ['go test ./... | tail', 'FAIL\tgithub.com/x/y\t0.2s', 'failed'],
    ['go test ./... | tail', 'ok  \tgithub.com/x/y\t0.2s', 'passed'],
  ])('%s: %s', (command, output, outcome) => {
    expect(outcomes(command, output)).toEqual({ test: outcome })
  })
})

describe('checkOutcome: a kind is judged by its own lines (BTN-2418)', () => {
  it('failed tests leave the types that ran before them alone, and the other way round', () => {
    const both = 'npm run typecheck 2>&1 | tail -3; npm test 2>&1 | tail -5'
    expect(outcomes(both, `${HEAD}\n${RED}`)).toEqual({ types: 'passed', test: 'failed' })
    expect(outcomes(both, `${HEAD}\n${TS_ERROR}\n${GREEN}`)).toEqual({ types: 'failed', test: 'passed' })
  })

  it('a chain that failed says nothing of a kind without lines', () => {
    expect(outcomes('npm run typecheck && npm test', RED, { failed: true })).toEqual({ types: 'unknown', test: 'failed' })
    expect(outcomes('npm run typecheck && npm test', `${HEAD}\n${TS_ERROR}`, { failed: true })).toEqual({ types: 'failed', test: 'unknown' })
    expect(outcomes('npm run typecheck && npm test', '', { failed: true })).toEqual({ types: 'unknown', test: 'unknown' })
    expect(outcomes('npm run typecheck && npm test', '')).toEqual({ types: 'passed', test: 'passed' })
  })

  it('each printed code goes to the command before it', () => {
    const command = 'npm run typecheck > a 2>&1; echo "exit $?"; npm test > b 2>&1; echo "exit $?"'
    expect(outcomes(command, 'exit 0\nexit 1')).toEqual({ types: 'passed', test: 'failed' })
    expect(outcomes(command, 'exit 2\nexit 0')).toEqual({ types: 'failed', test: 'passed' })
    expect(outcomes(command, 'exit 0')).toEqual({ types: 'unknown', test: 'unknown' })
  })

  it('codes of commands side by side come in any order, so equal words tell only a green pair', () => {
    const command = '(npm run typecheck > a; echo "exit $?") & (npm test > b; echo "exit $?") & wait'
    expect(outcomes(command, 'exit 0\nexit 0')).toEqual({ types: 'passed', test: 'passed' })
    expect(outcomes(command, 'exit 0\nexit 1')).toEqual({ types: 'unknown', test: 'unknown' })
  })

  it("a script's later kinds never ran when an earlier one failed", () => {
    const eslint = '✖ 1 problem (1 error, 0 warnings)'
    expect(outcomes('npm run verify 2>&1 | tail', eslint)).toEqual({ lint: 'failed', types: 'unknown', test: 'unknown' })
    expect(outcomes('npm run verify 2>&1 | tail', GREEN)).toEqual({ lint: 'passed', types: 'passed', test: 'passed' })
  })
})

describe('checkOutcome: a doubt is unknown, never passed (BTN-2418)', () => {
  it.each<[string, string, string]>([
    ['types that went to a file', 'npm run typecheck > .temp/log 2>&1; ls', ''],
    ['types through grep', 'npm run typecheck 2>&1 | grep -c error; ls', '0'],
    ['types through two cuts', 'npm run typecheck 2>&1 | tail -5 | cut -c1-200; ls', HEAD],
    ["only the head of npm's own lines", 'npm run typecheck 2>&1 | head -4; ls', HEAD],
    ['a time limit that may have ended them', 'timeout 5 npx tsc --noEmit | tail -3', ''],
    ['nobody waited for them', 'npx tsc --noEmit & sleep 1', ''],
    ['they may not have begun', 'git merge dev && npx tsc --noEmit | tail -3; ls', ''],
    ['the branch may not have been taken', 'if test -f a; then npx tsc --noEmit | tail -3; fi; ls', ''],
    ['an error cut to its last line', 'npx tsc --noEmit | tail -1; ls', "    Type 'string' is not assignable to type 'number'."],
    ['no compiler there', 'npx tsc --noEmit 2>&1 | tail -3; ls', 'sh: 1: tsc: not found'],
    ['no such folder', 'cd nowhere && npx tsc --noEmit 2>&1 | tail -3; ls', 'bash: line 1: cd: nowhere: No such file or directory'],
    ['an output the agent cut', 'npx tsc --noEmit; ls', '<persisted-output>\nOutput too large (45KB). Full output saved to: /x/y.txt'],
    ['a command that failed itself', 'npx tsc --noEmit | tail -3; false', ''],
  ])('%s', (_, command, output) => {
    expect(outcomes(command, output, { failed: command.endsWith('false') })).toEqual({ types: 'unknown' })
  })

  it.each<[string, string, string]>([
    ['no line of a result', 'npx vitest run | tail -30', 'something else'],
    ['one summary for two runs', 'npx vitest run a > log; npx vitest run b | tail -3', GREEN],
    ['one summary for a loop of three', 'for i in 1 2 3; do npx vitest run | tail -3; done', GREEN],
    ['a loop of a length nobody knows', 'for f in $(ls); do npx vitest run $f | tail -3; done', GREEN],
    ['a file that failed to load, its count of files cut off', 'npx vitest run | grep -E "Tests |FAIL"', ' FAIL  src/b.test.ts [ src/b.test.ts ]\n      Tests  14 passed (14)'],
    ['a failure an old log names beside a green run', 'grep -n -A9 FAIL .temp/old.log; npx vitest run | tail', `36-      Tests  1 failed | 9 passed (10)\n${GREEN}`],
    ['only an old log', 'grep -n Tests .temp/old.log; npx vitest run > .temp/log; ls', '36:      Tests  9 passed (9)'],
    ['no test that ran', 'npm test | tail -3', 'vitest: passed — no test files ran; report .temp/vitest-last.json'],
    ['a run cut off', 'npm test | tail -3', 'vitest: INTERRUPTED — 3 passed, 9 unfinished of 12 tests in 2 files; report x'],
  ])('tests: %s', (_, command, output) => {
    expect(outcomes(command, output)).toEqual({ test: 'unknown' })
  })

  it('green tests beside an error outside them are a failed run', () => {
    expect(outcomes('npx vitest run | tail', `${GREEN}\n     Errors  1 error`)).toEqual({ test: 'failed' })
    expect(outcomes('npx vitest run | tail', ' Test Files  1 failed | 1 passed (2)\n      Tests  14 passed (14)')).toEqual({ test: 'failed' })
  })
})

describe('callEnd', () => {
  it('keeps what the whole output says, not only its shown tail', () => {
    const end = callEnd('npx vitest run | tail -5; ls docs', false, `${GREEN}\n${NOISE}`)
    expect(end.tail).not.toContain('Tests')
    expect(end.found).toEqual({ vitest: { passed: 1 } })
  })

  it('keeps nothing of the kind for a command that checks nothing', () => {
    expect(callEnd('cat log', false, GREEN)).toEqual({ failed: false })
  })

  it('an end read before it kept its findings is judged by its tail', () => {
    const judge = (command: string, tail: string) => {
      const check = checkOf(command, { checks: [], scripts })!
      return checkOutcome(check, check.kinds[0]!, { failed: false, tail })
    }
    expect(judge('npm test | tail -5', GREEN)).toBe('passed')
    expect(judge('npm run typecheck | tail -5', HEAD)).toBe('passed')
    expect(judge('npm run typecheck; ls docs', NOISE.split('\n').slice(-40).join('\n'))).toBe('unknown')
  })
})
