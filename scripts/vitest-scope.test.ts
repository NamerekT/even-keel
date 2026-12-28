import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread } from 'node:worker_threads'
import { describe, expect, it } from 'vitest'
import { excludedEndToEnd, includedTests, isolatedFiles, needsBrowser, needsIsolation, partOfRun, TESTS } from './vitest-scope.js'

const ALL = ['src/e2e/**', 'src/e2e-cli/**', 'src/e2e-trackers/**']

describe('the test files', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const files = globSync(['{src,web/src,tally/src,plugins,scripts,deploy,test}/**/*.{test,fixture}.{ts,mjs}'], { cwd: root, exclude: ['**/node_modules/**'] })
  const read = (path: string) => readFileSync(join(root, path), 'utf8')

  it("measure their own thread's CPU time, not that of the process, which counts the threads beside it", () => {
    expect(files.length).toBeGreaterThan(1000)
    const wrong = files.filter((path) => /\bprocess\.cpuUsage\(/.test(read(path)))
    expect(wrong, 'Use process.threadCpuUsage() (docs/tests.md, "Time, processes, git and the database").').toEqual([])
  })

  it('give every block that drives a real browser a time limit of its own', () => {
    const browser = files.filter((path) => path.includes('.test.') && needsBrowser(read(path)))
    expect(browser.length).toBeGreaterThan(20)
    const wrong = browser.filter((path) => {
      const blocks = read(path).split('\n').filter((line) => line.includes('.skipIf(engine === undefined)'))
      return blocks.length === 0 || !blocks.every((line) => line.includes('timeout:'))
    })
    expect(wrong, 'Set { timeout: 30_000 } on the describe.skipIf(engine === undefined) line (docs/tests.md, "Time, processes, git and the database").').toEqual([])
  })
})

describe('excludedEndToEnd', () => {
  it('leaves every end-to-end folder out of a bare run', () => {
    expect(excludedEndToEnd(['run'], 'test')).toEqual(ALL)
    expect(excludedEndToEnd(['run', 'src/chain/', '--shard=1/3'], 'test')).toEqual(ALL)
  })

  it('keeps a folder the run names, in any spelling of the path', () => {
    expect(excludedEndToEnd(['run', 'src/e2e/'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e/ci-fix'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src\\e2e-cli\\opencode.test.ts'], 'test')).toEqual(['src/e2e/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'D:/repo/src/e2e-trackers/'], 'test')).toEqual(['src/e2e/**', 'src/e2e-cli/**'])
  })

  it('does not take a neighbour folder for a named one', () => {
    expect(excludedEndToEnd(['run', 'src/e2e-cli/'], 'test')).toEqual(['src/e2e/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e-fixtures.ts'], 'test')).toEqual(ALL)
  })

  it('keeps everything under the mode all', () => {
    expect(excludedEndToEnd(['run', '--mode', 'all'], 'all')).toEqual([])
  })

  it("keeps the folder of the run's mode, whatever else the run names", () => {
    expect(excludedEndToEnd(['run', '--mode', 'e2e'], 'e2e')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', '--mode', 'e2e-cli', 'opencode'], 'e2e-cli')).toEqual(['src/e2e/**', 'src/e2e-trackers/**'])
  })
})

describe('includedTests', () => {
  it('leaves only its folder in under the mode of an end-to-end folder, so that a file named beside it narrows the run', () => {
    expect(includedTests(['src/**/*.test.ts'], 'e2e')).toEqual(['src/e2e/**/*.test.ts'])
    expect(includedTests(['src/**/*.test.ts'], 'e2e-trackers')).toEqual(['src/e2e-trackers/**/*.test.ts'])
  })

  it('leaves the files as they are under any other mode', () => {
    expect(includedTests(['src/**/*.test.ts'], 'test')).toEqual(['src/**/*.test.ts'])
    expect(includedTests(['src/**/*.test.ts'], 'all')).toEqual(['src/**/*.test.ts'])
  })

  it('has a script for each folder, which names it by the mode and not by a path: vitest adds up the paths', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }
    expect([scripts['test:e2e'], scripts['test:cli'], scripts['test:trackers']]).toEqual(['vitest run --mode e2e', 'vitest run --mode e2e-cli', 'vitest run --mode e2e-trackers'])
  })
})

describe('the pool', () => {
  it('runs each worker as a process: on Windows threads leak the pipes of their children to one another (BTN-2425)', () => {
    expect(isMainThread, 'Keep the forks pool (docs/tests.md, "The unit suite\'s speed").').toBe(true)
  })
})

describe('needsIsolation', () => {
  it('keeps a file that replaces a module in a worker of its own', () => {
    expect(needsIsolation('src/a.test.ts', "vi.mock('node:fs/promises', () => ({ stat: vi.fn() }))")).toBe(true)
    expect(needsIsolation('src/a.test.ts', "  vi.doMock('./npm.js', factory)")).toBe(true)
    expect(needsIsolation('src/a.test.ts', "vi.unmock('./npm.js')")).toBe(true)
    expect(needsIsolation('src/a.test.ts', 'vi.doUnmock(path)')).toBe(true)
  })

  it('keeps every end-to-end scenario in a worker of its own', () => {
    expect(needsIsolation('src/e2e/chain.test.ts', '')).toBe(true)
    expect(needsIsolation('src\\e2e-cli\\opencode.test.ts', '')).toBe(true)
    expect(needsIsolation('src/e2e-trackers/linear.test.ts', '')).toBe(true)
  })

  it('keeps a test of the page in a worker of its own (BTN-2340)', () => {
    // In two pieces: Vitest reads the environment from any place of the source, this file's too.
    const environment = (name: string) => `// @vitest-${'environment'} ${name}\nimport { it } from 'vitest'`
    expect(needsIsolation('web/src/a.test.ts', environment('happy-dom'))).toBe(true)
    expect(needsIsolation('web/src/a.test.ts', environment('node'))).toBe(false)
  })

  it('lets a file without module mocks and without a page share a worker', () => {
    expect(needsIsolation('src/a.test.ts', "vi.spyOn(Date, 'now'); vi.stubGlobal('fetch', fetch); vi.fn()")).toBe(false)
    expect(needsIsolation('src/a.test.ts', "// vi.mock is not used here: the module takes a reader\nconst mocked = vi.mocked(read)")).toBe(false)
    expect(needsIsolation('src/e2e-fixtures.test.ts', '')).toBe(false)
  })
})

describe('isolatedFiles', () => {
  it('finds the isolated files under the root, whatever the current folder, without the excluded ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'vitest-scope-'))
    try {
      const write = (path: string, text: string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), text)
      }
      write('src/mocks.test.ts', "vi.mock('node:fs')")
      write('src/plain.test.ts', 'vi.fn()')
      write('src/e2e/chain.test.ts', '')
      write('src/e2e-cli/cli.test.ts', '')
      write('src/mocks.ts', "vi.mock('node:fs')")
      expect(isolatedFiles(root, ['src/**/*.test.ts'], ['src/e2e-cli/**'])).toEqual(['src/e2e/chain.test.ts', 'src/mocks.test.ts'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('needsBrowser', () => {
  it('takes a file that imports the engine of the browser tests or a launch of it', () => {
    expect(needsBrowser("import { site, testEngine, type Site } from './engine.fixture.js'")).toBe(true)
    expect(needsBrowser("import {\n  ALL_FREE,\n  launchEngine,\n} from '../../../src/browser/engine.fixture.js'")).toBe(true)
  })

  it('leaves a file that takes only the site of the fixture, or names the engine in a string', () => {
    expect(needsBrowser("import { site, type Site } from '../../src/browser/engine.fixture.js'")).toBe(false)
    expect(needsBrowser("write(\"import { testEngine } from './engine.fixture.js'\")")).toBe(false)
    expect(needsBrowser("import { x } from './x.js'\nimport { site } from './engine.fixture.js'\nconst testEngine = 1")).toBe(false)
  })
})

describe('the two parts CI runs the unit tests in', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const exclude = ['**/node_modules/**', ...ALL]
  const files = (mode: string) => {
    const part = partOfRun(root, TESTS, exclude, mode)
    return globSync(part.include, { cwd: root, exclude: part.exclude }).map((path) => path.replaceAll('\\', '/')).sort()
  }

  it('hold every file exactly once', () => {
    const [browser, rest, all] = [files('browser'), files('no-browser'), files('test')]
    expect(browser).toContain('web/src/mirror/frame.test.ts')
    expect(rest).toContain('desktop/src/agent-seen.test.ts')
    expect([...browser, ...rest].sort()).toEqual(all)
  })

  // `jobs`: the jobs without the browser — `test`, and in `test.yml` the one on Postgres.
  it.each([
    { file: 'test.yml', jobs: 2 },
    { file: 'macos.yml', jobs: 1 },
  ])('each run in a job of $file, and only the job of the browser installs it', ({ file, jobs }) => {
    const workflow = readFileSync(join(root, '.github/workflows', file), 'utf8')
    expect(workflow.match(/run: npm test -- --mode no-browser\b/g)).toHaveLength(jobs)
    expect(workflow.match(/run: npm run test:browser\b/g)).toHaveLength(1)
    expect(workflow.match(/playwright-core install chromium/g)).toHaveLength(1)
    const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(scripts['test:browser']).toBe('vitest run --mode browser')
  })
})
