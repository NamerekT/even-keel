import { describe, expect, it } from 'vitest'
import { checkOf, mayBeCheck, outputTail } from './checks.js'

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

describe('checkOf: how a command is called (BTN-2418)', () => {
  it.each([
    ['(npm run typecheck 2>&1 | tail -5) & npx vitest run src/x 2>&1 | tail -5; wait', ['types', 'test']],
    ['timeout 110 npx vitest run src/x', ['test']],
    ['timeout -k 5 --signal=KILL 2m npx vitest run src/x', ['test']],
    ['time npx vitest run', ['test']],
    ['nice -n 10 npx tsc --noEmit', ['types']],
    ['npm run -s typecheck', ['types']],
    ['npm --silent run typecheck', ['types']],
    ['npm -s test', ['test']],
    ['npm run typecheck --silent 2>&1', ['types']],
    ['for i in 1 2 3; do npx vitest run src/x; done', ['test']],
    ['for i in 1 2 3\ndo\n  npx vitest run src/x || break\ndone | tail -3', ['test']],
    ['if npx tsc --noEmit; then npx vitest run; else echo no; fi', ['types', 'test']],
    ['{ npm test; npm run lint; } > .temp/log 2>&1', ['test', 'lint']],
    ['npm --prefix desktop run typecheck', ['types']],
    ['npm run --prefix=desktop typecheck', ['types']],
    ['pnpm --filter web lint', ['lint']],
    ['OUT=$(npx vitest run 2>&1); echo "$OUT" | tail -3', ['test']],
    ['node_modules/.bin/vitest run src/x', ['test']],
    ['# the types first, that is what\'s quick\nnpx tsc --noEmit', ['types']],
    ['npx vitest run \\\n  src/x', ['test']],
    ['cat > a.md <<EOF\nit\'s a text\nEOF\nnpx eslint .', ['lint']],
    ['git commit -m "$(cat <<\'EOF\'\nDon\'t (stop\nEOF\n)" && npm test', ['test']],
  ])('%s', (command, kinds) => {
    expect(checkOf(command, none)?.kinds).toEqual(kinds)
  })

  it.each([
    ['a word in quotes', 'grep -E "claude|vitest" src/a.ts'],
    ['a chain in quotes', "echo 'first; npm test && tsc'"],
    ["a heredoc's body", "cat > run.sh <<'EOF'\nnpm test\nnpx tsc --noEmit\nEOF"],
    ['a command of another computer', "ssh host 'cd app && npm test'"],
    ['a command of a WSL shell', "wsl -e bash -lc 'npm test; npm run lint'"],
    ['a comment', 'ls # then; npm test'],
    ['a look at a log', "while ! grep -q '^vitest: ' test.log; do sleep 3; done; tail -3 test.log"],
  ])('is no check for %s', (_, command) => {
    expect(checkOf(command, none)).toBeNull()
    expect(mayBeCheck(command)).toBe(false)
  })

  it('reads a command nobody closed, and one nested past any sense', () => {
    expect(checkOf('npx vitest run -t "it (works', none)?.kinds).toEqual(['test'])
    expect(checkOf('('.repeat(20_000), none)).toBeNull()
    expect(checkOf('"$('.repeat(20_000), none)).toBeNull()
  })
})

describe('checkOf: wrappers', () => {
  it('keeps the kind of a script with a plain name whatever its body builds (BTN-2418)', () => {
    const scripts = { typecheck: 'tsc -p a.json --noEmit && tsc -p web/a.json', lint: 'eslint . && tsc -p a.json', verify: 'npm run typecheck && vitest run', build: 'tsc -p a.json && vite build' }
    const kinds = (command: string) => checkOf(command, { checks: [], scripts })?.kinds
    expect(kinds('npm run typecheck')).toEqual(['types'])
    expect(kinds('npm run lint')).toEqual(['lint'])
    expect(kinds('npm run verify')).toEqual(['types', 'test'])
    expect(kinds('npm run build')).toEqual(['build'])
  })

  it("reads a script of `--prefix` in that folder's package, by its name without one (BTN-2418)", () => {
    const context = { checks: [], scripts: { all: 'vitest run', dist: 'vitest run' }, folders: { desktop: { all: 'tsc -p . --noEmit' } } }
    expect(checkOf('npm --prefix desktop run all', context)?.kinds).toEqual(['types'])
    expect(checkOf('npm --prefix desktop run dist', context)).toBeNull()
    expect(checkOf('npm --prefix other run all', context)).toBeNull()
    expect(checkOf('npm --prefix other run lint', context)?.kinds).toEqual(['lint'])
  })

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

describe('checkOf: the text of a run (BTN-2506)', () => {
  const scripts = { typecheck: 'tsc --noEmit -p . && tsc --noEmit -p web', verify: 'npm run typecheck && vitest run', test: 'vitest run' }
  const texts = (command: string) => (checkOf(command, { checks: [], scripts })?.parts ?? []).map(({ kind, text }) => [kind, text])

  it.each([
    ['npx vitest run src/x 2>&1 | tail -15', 'npx vitest run src/x'],
    ['npx vitest run src/x > .temp/log 2>&1; tail .temp/log', 'npx vitest run src/x'],
    ['npx vitest run >> "a log.txt" 2>/dev/null --bail 1', 'npx vitest run --bail 1'],
    ['npx vitest run &> >(tee log)', 'npx vitest run'],
    ['npx vitest run *> $null', 'npx vitest run'],
    ['npx vitest run <<< "yes" src/x', 'npx vitest run src/x'],
    ['npx vitest run src/test2>log', 'npx vitest run src/test2'],
    ['npx vitest run \\\n    src/a \\\n    src/b', 'npx vitest run src/a src/b'],
    ['npx vitest run -t "a  > b" src/x', 'npx vitest run -t "a  > b" src/x'],
    ["npx vitest run -t 'it (works", "npx vitest run -t 'it (works"],
    ['out=$(npm test 2>&1); echo "$out"', 'npm test'],
    ['if ! npm test > log; then cat log; fi', 'npm test'],
  ])('%s', (command, text) => {
    expect(texts(command)).toEqual([['test', text]])
  })

  it('is the check alone of a script with a heredoc before it', () => {
    const command = "cat > .temp/a.html <<'E'\n<p>npm test > x</p>\nE\nnode -e \"serve()\" & (sleep 1; npm run mirror -- --out .temp 2>&1 | cut -c1-250) & npm run typecheck > .temp/tc.log 2>&1 & wait; tail -5 .temp/tc.log"
    expect(new Set(texts(command).map(String))).toEqual(new Set(['types,npm run typecheck']))
  })

  it('is each run its own, and the command as written for the runs of a package script', () => {
    expect(texts('npx tsc --noEmit && npx vitest run a; npx vitest run b')).toEqual([['types', 'npx tsc --noEmit'], ['test', 'npx vitest run a'], ['test', 'npx vitest run b']])
    expect(new Set(texts('npm run verify 2>&1 | tail').map(([, text]) => text))).toEqual(new Set(['npm run verify']))
  })

  it("is absent for a project's command of no known tool", () => {
    expect(checkOf('./scripts/ci.sh', { checks: ['./scripts/ci.sh'] })?.parts[0]).not.toHaveProperty('text')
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

describe('outputTail', () => {
  it('keeps the last lines without colour codes', () => {
    const output = Array.from({ length: 60 }, (_, index) => `\u001b[31mline ${index}\u001b[39m`).join('\n')
    const tail = outputTail(output)
    expect(tail.split('\n')).toHaveLength(40)
    expect(tail.endsWith('line 59')).toBe(true)
    expect(tail).not.toContain('\u001b')
  })
})
