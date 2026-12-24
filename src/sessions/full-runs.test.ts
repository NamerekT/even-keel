import { describe, expect, it } from 'vitest'
import { afterCd, fullRuns, programOf } from './full-runs.js'

const SCRIPTS = {
  test: 'vitest run',
  'test:e2e': 'vitest run src/e2e/',
  'test:all': 'vitest run --mode all',
  'test:web': 'cd web && vitest run',
  typecheck: 'tsc -p . --noEmit',
  build: 'tsc -p . && node copy.js',
  verify: 'npm run typecheck && npm test',
  free: 'node stop-tests.js && vitest run',
}
/** The ids of the runs that surely begin in the folder the command starts in. */
const sure = (command: string, scripts: Record<string, string> = SCRIPTS) => fullRuns(command, scripts).runs.filter((run) => !run.moved && !run.doubt).map(({ id }) => id)

describe('fullRuns', () => {
  it.each([
    'npm test', 'npm t', 'npm run test', 'npm run -s test', 'npm test --silent', 'pnpm test', 'yarn test', 'npx vitest run', 'node_modules/.bin/vitest run',
    'npm test 2>&1 | tail -15', 'npm test > .temp/test.log 2>&1; echo "exit $?"; tail -5 .temp/test.log', 'timeout 590 npm test', '(time npm test) > log 2>&1',
    'npm run typecheck && npm test', 'npm run typecheck 2>&1 | tail -3; npm test', '(npm run typecheck > tc.log 2>&1; echo "tc $?") & npm test', 'npm run build && npm test',
    'git add -A && git commit -qm "message" && npm test', 'npm run verify', 'out=$(npm test 2>&1); echo "$out"', 'npm test && pkill node', 'tail -5 old.log; npm test',
  ])('takes for a full run: %s', (command) => {
    expect(sure(command)).toEqual(['vitest run'])
  })

  it.each([
    // Not the whole of the tests, or an argument nobody knows here.
    'npx vitest run src/a.test.ts', 'npx vitest run src', 'npx vitest run -t "a name"', 'npx vitest run --changed', 'npx vitest run --shard=1/2', 'npm test -- src/a.test.ts',
    'npm test -- --reporter=dot', 'npm run test:e2e', 'npm run test:all', 'npm --prefix desktop test', 'npm test -w desktop', 'TMPDIR=/disk npm test', 'env CI=1 npx vitest run',
    // Not tests, or only their name.
    'npm run typecheck', 'npm run build', 'npx eslint .', 'npx playwright test', 'npm install', 'echo "npm test"', "grep -rn 'npm test' docs", 'git commit -m "npm test; npm test"',
    "cat > note.md <<'EOF'\nnpm test\nEOF", '# npm test', 'bash -c "npm test"', 'vitest --version', 'npm run missing',
    // It may not begin, or begins elsewhere.
    '[ -f package.json ] && false || npm test', 'if grep -q a b; then npm test; fi', 'npm run test:web', 'ls; cd web && npm test', '(cd web && npm run build); npm test', 'export TMPDIR=/disk; npm test',
    // It waits for the first run or stops it.
    'sleep 60; npm test', 'until grep -q "^vitest:" test.log; do sleep 5; done; npm test', 'while pgrep -f vitest; do :; done; npm test', 'wait; npm test', 'tail --pid=123 -f /dev/null; npm test',
    'pkill -f vitest; npm test', 'taskkill /F /PID 12; npm test', 'echo $(pkill vitest); npm test', "timeout 60 bash -c 'until grep -q exit log; do sleep 2; done'; npm test", 'npm run free',
  ])('takes for none that is sure: %s', (command) => {
    expect(sure(command)).toEqual([])
  })

  it("takes the project's test script as it is written, one run with itself alone", () => {
    const scripts = { test: 'NODE_ENV=test jest --coverage', unit: 'jest --coverage' }
    expect(sure('npm test', scripts)).toEqual(['NODE_ENV=test jest --coverage'])
    expect(fullRuns('npm test', scripts).runs[0]!.program).toBe('jest --coverage')
    expect(sure('npx jest --coverage', scripts)).toEqual([])
    expect(sure('npm run unit', scripts)).toEqual([])
    expect(sure('npx jest', scripts)).toEqual(['jest'])
    expect(sure('npm test', { test: 'playwright test' })).toEqual([])
    expect(sure('npm test', { test: 'npm test' })).toEqual([])
  })

  it.each([
    ['pytest', ['pytest']], ['python -m pytest', ['pytest']], ['pytest tests/a.py', []], ['cargo test', ['cargo test']], ['cargo test parser', []],
    ['go test ./...', ['go test ./...']], ['go test ./parser', []], ['dotnet test', ['dotnet test']], ['dotnet test --filter a', []], ['node --test', ['node --test']], ['./gradlew test', []],
  ])('of the table of runners, %s', (command, found) => {
    expect(sure(command)).toEqual(found)
  })

  it('tells whether the command does something else too', () => {
    expect(fullRuns('npm run typecheck && npm test', SCRIPTS).others).toBe(true)
    expect(fullRuns('npm test && git push', SCRIPTS).others).toBe(true)
    expect(fullRuns('npm test 2>&1 | tail -5; echo done', SCRIPTS).others).toBe(false)
  })
})

it.each([
  ['cd web && npm test', 'web', ' npm test'],
  ['cd "/a b/web"; npm test', '/a b/web', ' npm test'],
  ['cd D:\\abc\\web\nnpm test', 'D:\\abc\\web', 'npm test'],
  ['cd "$ROOT" && npm test', undefined, 'cd "$ROOT" && npm test'],
  ['cd ~/abc && npm test', undefined, 'cd ~/abc && npm test'],
  ['cd web || npm test', undefined, 'cd web || npm test'],
  ['npm test', undefined, 'npm test'],
])('afterCd: %s', (command, folder, rest) => {
  expect(afterCd(command)).toEqual({ ...(folder !== undefined && { folder }), rest })
})

it.each([
  ['node /home/user/abc/node_modules/.bin/vitest run', 'vitest run'],
  ['"C:\\Program Files\\nodejs\\node.exe" "D:\\my abc\\node_modules\\vitest\\vitest.mjs" run', 'vitest run'],
  ['node node_modules/jest/bin/jest.js --coverage', 'jest --coverage'],
  ['/usr/bin/python3 -m pytest', 'pytest'],
  ['/usr/bin/python3 /usr/bin/pytest', 'pytest'],
  ['node --test', 'node --test'],
  ['bun test', 'bun test'],
  ['"C:\\Program Files\\dotnet\\dotnet.exe" test', 'dotnet test'],
  // What the shell and npm were given is not what runs now.
  ["/bin/bash -c eval 'npx vitest run; sleep 600'", "bash -c eval npx vitest run; sleep 600"],
  ['npm test', 'npm test'],
  ['node --conditions node /abc/node_modules/vitest/dist/workers/forks.js', 'node --conditions node /abc/node_modules/vitest/dist/workers/forks.js'],
  ['', ''],
])('programOf: %s', (line, program) => {
  expect(programOf(line)).toBe(program)
})
