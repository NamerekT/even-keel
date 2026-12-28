import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prepareEngine, type EnginePrep } from './browser-engine.js'

const ON_CI = { GITHUB_ACTIONS: 'true' }

describe('the browser engine of a run on CI', () => {
  let dir: string
  let browser: string
  let plain: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'browser-engine-'))
    browser = join(dir, 'browser.test.ts')
    plain = join(dir, 'plain.test.ts')
    writeFileSync(browser, "import { site, testEngine } from './engine.fixture.js'\n")
    writeFileSync(plain, "import { site } from './engine.fixture.js'\n")
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function prepare(given: Partial<EnginePrep>) {
    const install = vi.fn()
    const log = vi.fn()
    prepareEngine({ env: ON_CI, files: [plain, browser], installed: () => false, install, log, ...given })
    return { install, log }
  }

  it('is installed when a file of the run needs it and there is none', () => {
    expect(prepare({}).install).toHaveBeenCalledOnce()
  })

  it('is not downloaded a second time', () => {
    expect(prepare({ installed: () => true }).install).not.toHaveBeenCalled()
  })

  it('is left alone on a machine that is not CI', () => {
    expect(prepare({ env: {} }).install).not.toHaveBeenCalled()
  })

  it('is not wanted by a run without browser tests', () => {
    expect(prepare({ files: [plain] }).install).not.toHaveBeenCalled()
  })

  it('that fails to install leaves the other tests to run', () => {
    const install = () => {
      throw new Error('no network')
    }
    const { log } = prepare({ install })
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('no network'))
  })
})
