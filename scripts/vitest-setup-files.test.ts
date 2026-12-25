import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

const RUN = `
const [root, plugin] = process.argv.slice(1)
const { startVitest } = await import('vitest/node')
const { setupFilesByUrl } = await import(plugin)
const vitest = await startVitest('test', [], {
  root, config: false, run: true, watch: false, globals: true, reporters: ['dot'], include: ['*.test.js'],
  related: ['a.test.js', 'b.test.js', 'c.test.js'], pool: 'forks', isolate: false, maxWorkers: 1, setupFiles: ['setup.js'],
}, { plugins: [setupFilesByUrl(['setup.js'])] })
await vitest.close()
`

describe('setupFilesByUrl', { timeout: 60_000 }, () => {
  let root: string | undefined
  afterEach(() => { if (root !== undefined) rmSync(root, { recursive: true, force: true }) })

  it('lets the setup files run before every test file of a shared worker in a run of the related files (BTN-2389)', async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-setup-files-')))
    const log = join(root, 'setup.log')
    writeFileSync(join(root, 'setup.js'), `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(log)}, process.pid + '\\n')\n`)
    for (const name of ['a', 'b', 'c']) writeFileSync(join(root, `${name}.test.js`), `it('passes', () => {})\n`)

    // Without the variables of this run's own worker: the inner vitest is a run of its own.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST')))
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', RUN, root, new URL('vitest-setup-files.ts', import.meta.url).href], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), env,
    })

    const workers = readFileSync(log, 'utf8').trim().split('\n')
    expect(new Set(workers).size, 'the three files share a worker').toBe(1)
    expect(workers).toHaveLength(3)
  })
})
