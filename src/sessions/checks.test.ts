import { describe, expect, it } from 'vitest'
import { checkOf, checkOutcome, mayBeCheck, outputTail } from './checks.js'

const none = { checks: [] }

describe('checkOf: the built-in runners', () => {
  it.each([
    ['npx vitest run src/chain', ['test']],
    ['npx vitest run src/e2e/chain', ['e2e']],
    ['jest --ci', ['test']],
    ['npx playwright test', ['e2e']],
    ['npx tsc --noEmit', ['types']],
    ['npx eslint .', ['lint']],
    ['npx biome check src', ['lint']],
    ['npx vite build', ['build']],
    ['dotnet test', ['test']],
    ['dotnet build -c Release', ['build']],
    ['dotnet format --verify-no-changes', ['lint']],
    ['cargo nextest run', ['test']],
    ['cargo clippy -- -D warnings', ['lint']],
    ['cargo check', ['types']],
    ['go test ./...', ['test']],
    ['go vet ./...', ['lint']],
    ['golangci-lint run', ['lint']],
    ['python -m pytest -q', ['test']],
    ['uv run ruff check .', ['lint']],
    ['mypy src', ['types']],
    ['./gradlew test', ['test']],
    ['mvn verify', ['test']],
    ['bun test', ['test']],
  ])('%s', (command, kinds) => {
    expect(checkOf(command, none)?.kinds).toEqual(kinds)
  })

  it('takes every runner of a chain of commands, in order and once', () => {
    expect(checkOf('cd web && npx tsc --noEmit && npx vitest run && npx vitest run src/x', none)?.kinds).toEqual(['types', 'test'])
  })

  it('is no check for a command of no runner', () => {
    expect(checkOf('git status', none)).toBeNull()
    expect(checkOf('grep -n vitest src/a.ts', none)).toBeNull()
  })
})

describe('checkOf: wrappers', () => {
  it('tells the kind by the script name', () => {
    expect(checkOf('npm test', none)?.kinds).toEqual(['test'])
    expect(checkOf('npm run typecheck', none)?.kinds).toEqual(['types'])
    expect(checkOf('pnpm lint', none)?.kinds).toEqual(['lint'])
    expect(checkOf('yarn test:e2e', none)?.kinds).toEqual(['e2e'])
    expect(checkOf('make build', none)?.kinds).toEqual(['build'])
    expect(checkOf('just verify', none)?.kinds).toEqual(['check'])
  })

  it('reads the body of a package script with the table', () => {
    const scripts = { verify: 'tsc --noEmit && vitest run', storage: 'node dist/storage.js' }
    expect(checkOf('npm run verify', { checks: [], scripts })?.kinds).toEqual(['types', 'test'])
    expect(checkOf('npm run storage', { checks: [], scripts })).toBeNull()
  })

  it('follows a script that runs other scripts', () => {
    const scripts = { all: 'npm run t && npm run b', t: 'vitest run', b: 'vite build' }
    expect(checkOf('npm run all', { checks: [], scripts })?.kinds).toEqual(['test', 'build'])
  })

  it('is no check for a script of an unknown name and no body', () => {
    expect(checkOf('npm run storage', none)).toBeNull()
    expect(checkOf('npm install', none)).toBeNull()
  })
})

describe("checkOf: the project's check commands", () => {
  it('is a check of its runner, or a plain check of an unknown command', () => {
    expect(checkOf('npm run storage', { checks: ['npm run storage'] })?.kinds).toEqual(['check'])
    expect(checkOf('./scripts/ci.sh', { checks: [' ./scripts/ci.sh '] })?.kinds).toEqual(['check'])
    expect(checkOf('npx vitest run', { checks: ['npx vitest run'] })?.kinds).toEqual(['test'])
  })
})

describe('mayBeCheck', () => {
  it('holds for a runner and a wrapper, not for other commands', () => {
    expect(mayBeCheck('npm test 2>&1 | tail -30')).toBe(true)
    expect(mayBeCheck('npm run storage')).toBe(true)
    expect(mayBeCheck('make all')).toBe(true)
    expect(mayBeCheck('git log --oneline')).toBe(false)
    expect(mayBeCheck('npm install')).toBe(false)
  })
})

describe('checkOutcome', () => {
  const vitest = checkOf('npx vitest run', none)!

  it("trusts the exit of a command that ends with the check's", () => {
    expect(checkOutcome('npx vitest run', vitest, { failed: true })).toBe('failed')
    expect(checkOutcome('cd x && npx vitest run', vitest, { failed: false })).toBe('passed')
  })

  it("reads the summary line where a pipe hides the check's exit", () => {
    const piped = 'npx vitest run 2>&1 | tail -30'
    expect(checkOutcome(piped, vitest, { failed: false, tail: ' Test Files  1 failed (1)\n      Tests  1 failed | 13 passed (14)' })).toBe('failed')
    expect(checkOutcome(piped, vitest, { failed: false, tail: '      Tests  14 passed (14)' })).toBe('passed')
    expect(checkOutcome(piped, vitest, { failed: false, tail: 'something else' })).toBe('unknown')
    expect(checkOutcome('npx vitest run || true', vitest, { failed: false })).toBe('unknown')
  })

  it('is unknown without an end, running while the call runs', () => {
    expect(checkOutcome('npx vitest run', vitest, undefined)).toBe('running')
  })

  it.each([
    ['cargo test | tail', 'test result: FAILED. 3 passed; 1 failed', 'failed'],
    ['pytest | tail', '==== 3 failed, 10 passed in 2.1s ====', 'failed'],
    ['dotnet test | tail', 'Failed!  - Failed: 1, Passed: 9', 'failed'],
    ['go test ./... | tail', 'FAIL\tgithub.com/x/y\t0.2s', 'failed'],
    ['go test ./... | tail', 'ok  \tgithub.com/x/y\t0.2s', 'passed'],
    ['npx tsc --noEmit | head', "src/a.ts(3,1): error TS2304: Cannot find name 'x'.", 'failed'],
  ])('%s', (command, tail, outcome) => {
    expect(checkOutcome(command, checkOf(command, none)!, { failed: false, tail })).toBe(outcome)
  })
})

describe('outputTail', () => {
  it('keeps the last lines without colour codes', () => {
    const output = Array.from({ length: 60 }, (_, index) => `\u001b[31mline ${index}\u001b[39m`).join('\n')
    const tail = outputTail(output)
    expect(tail.split('\n')).toHaveLength(40)
    expect(tail.endsWith('line 59')).toBe(true)
    expect(tail).not.toContain('\u001b')
  })
})
