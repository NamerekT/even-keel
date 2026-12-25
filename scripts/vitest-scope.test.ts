import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread } from 'node:worker_threads'
import { describe, expect, it } from 'vitest'
import { excludedEndToEnd, isolatedFiles, needsIsolation } from './vitest-scope.js'

const ALL = ['src/e2e/**', 'src/e2e-cli/**', 'src/e2e-trackers/**']

describe('the test files', () => {
  it("measure their own thread's CPU time, not that of the process, which counts the threads beside it", () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = globSync(['{src,web/src,tally/src,plugins,scripts,deploy,test}/**/*.{test,fixture}.{ts,mjs}'], { cwd: root, exclude: ['**/node_modules/**'] })
    expect(files.length).toBeGreaterThan(1000)
    const wrong = files.filter((path) => /\bprocess\.cpuUsage\(/.test(readFileSync(join(root, path), 'utf8')))
    expect(wrong, 'Use process.threadCpuUsage() (docs/tests.md, "Time, processes, git and the database").').toEqual([])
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
