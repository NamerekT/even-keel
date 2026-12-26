import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isAlive } from '../claude/tree.js'
import { BrowserEngine, engineRevision, type EngineDeps } from './engine.js'

let dir: string
let time: number
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'even-keel-engine-'))
  time = 0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function put(complete = true): string {
  const folder = join(dir, `chromium-${engineRevision()}`)
  const file = join(folder, 'chrome-of-this-system', ...{ win32: ['chrome.exe'], darwin: ['Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'] }[process.platform as string] ?? ['chrome'])
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '')
  if (complete) writeFileSync(join(folder, 'INSTALLATION_COMPLETE'), '')
  return file
}

function engine(over: Partial<EngineDeps> = {}) {
  const changes: Array<string | undefined> = []
  const made: BrowserEngine = new BrowserEngine({
    dir, env: () => ({}), log: () => {}, now: () => time, onChange: () => changes.push(made.problem()?.code),
    install: async () => ({ ok: true, output: '' }), check: async () => '', ...over,
  })
  return { made, changes }
}

describe('the browser engine', () => {
  it('is found where it was installed, an unfinished download is not', async () => {
    put(false)
    expect(engine().made.installed()).toBeUndefined()
    const file = put()
    const { made } = engine({ install: async () => { throw new Error('nothing to install') } })
    expect(made.installed()).toBe(file)
    expect(await made.ready(1_000)).toBe(file)
  })

  it('downloads once for everyone who waits and tells the page while it does', async () => {
    let runs = 0
    const { made, changes } = engine({ install: async () => { runs++; await Promise.resolve(); put(); return { ok: true, output: '' } } })
    made.want()
    expect(made.problem()?.code).toBe('browser.installing')
    const [first, second] = await Promise.all([made.ready(1_000), made.ready(1_000)])
    expect(first).toBe(second)
    expect(runs).toBe(1)
    expect(made.problem()).toBeUndefined()
    expect(changes).toEqual(['browser.installing', undefined])
  })

  it('takes the engine of an earlier version off the disk once the new one is here', async () => {
    const old = join(dir, 'chromium_headless_shell-1200')
    mkdirSync(old)
    const { made } = engine({ install: async () => { expect(existsSync(old)).toBe(true); put(); return { ok: true, output: '' } } })
    await made.ready(1_000)
    expect(existsSync(old)).toBe(false)
  })

  it('says the download goes on when a call cannot wait for its end', async () => {
    const { made } = engine({ install: () => new Promise(() => {}) })
    await expect(made.ready(10)).rejects.toThrow(/being downloaded.*again in a minute/)
  })

  it.each([
    ['getaddrinfo ENOTFOUND cdn.playwright.dev', 'browser.offline', /no network/],
    ['Error: ENOSPC: no space left on device', 'browser.installFailed', /could not be downloaded/],
  ])('gives a failure its code: %s', async (output, code, said) => {
    const { made } = engine({ install: async () => ({ ok: false, output }) })
    await expect(made.ready(1_000)).rejects.toThrow(said)
    expect(made.problem()?.code).toBe(code)
  })

  it('tries a failed download again by itself after a while, and at once for a call', async () => {
    let runs = 0
    const { made } = engine({ install: async () => { runs++; return { ok: false, output: 'ENOTFOUND' } } })
    await made.ready(1_000).catch(() => {})
    made.want()
    expect(runs).toBe(1)
    time = 11 * 60_000
    made.want()
    expect(runs).toBe(2)
    await made.ready(1_000).catch(() => {})
    await made.ready(1_000).catch(() => {})
    expect(runs).toBe(3)
  })

  it('tries a failed download again at once for a person who pressed the button', async () => {
    let runs = 0
    const { made } = engine({ install: async () => { runs++; return { ok: false, output: 'ENOTFOUND' } } })
    await made.ready(1_000).catch(() => {})
    made.want(true)
    expect(runs).toBe(2)
    made.want(true)
    expect(runs).toBe(2)
  })

  it('names the libraries Linux lacks and the command that brings them', async () => {
    put()
    const missing = 'chrome: error while loading shared libraries: libnss3.so: cannot open shared object file'
    const { made } = engine({ check: async () => missing })
    await expect(made.ready(1_000)).rejects.toThrow(/libnss3\.so.*install-deps chromium/)
    expect(made.problem()).toMatchObject({ code: 'browser.noLibraries', params: { library: 'libnss3.so' } })
  })

  it('ends a download at work when the service stops, and starts none after it', async () => {
    let pid: number | undefined
    const { made } = engine({
      install: (_dir, _env, started) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' })
          pid = child.pid
          started(pid)
          child.once('close', () => resolve({ ok: false, output: '' }))
        }),
    })
    const waiting = made.ready(10_000)
    const refused = expect(waiting).rejects.toThrow('Even Keel is stopping')
    await made.close()
    await refused
    expect(isAlive(pid)).toBe(false)
    expect(made.problem()).toBeUndefined()
    await expect(made.ready(10)).rejects.toThrow('Even Keel is stopping')
  })
})
