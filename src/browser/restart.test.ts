import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice, type Notice } from '../notice/notice.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type Caller } from './host.js'
import type { PageState, TabSink } from './live.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const tab = (name: string) => ({ ...ONE, name })

/** A viewer of a tab that keeps the last state of the page and why the watching ended. */
function viewer() {
  const told: { page?: PageState; ended?: Notice } = {}
  const sink: TabSink = { frame: async () => {}, files: () => {}, page: (page) => void (told.page = page), place: () => {}, ended: (why) => void (told.ended = why) }
  return { sink, told }
}

describe.skipIf(engine === undefined)('the tabs after a restart of the machine', { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let work: string
  let live: Set<string> | undefined
  let browsers: Browsers
  const make = () =>
    new Browsers({
      ...ALL_FREE,
      folder: () => work,
      dir,
      env: () => process.env,
      live: () => live,
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  const restart = async () => {
    await browsers.close()
    browsers = make()
  }
  const addressOf = async (name: string) => (await browsers.list(ONE)).find((line) => line.startsWith(`${name}: `))!.split(' ')[1]!

  beforeAll(async () => {
    local = await site({ '/': '<title>Start</title><h1>Start</h1>', '/next': '<title>Next</title><h1>Next</h1>', '/opens': '<title>Opens</title><a href="/shuts" target="_blank" rel="opener">Open</a>', '/shuts': '<title>Shuts</title><script>setTimeout(() => window.close(), 300)</script>' })
  })
  afterAll(() => local.close())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-restart-'))
    work = mkdtempSync(join(tmpdir(), 'even-keel-work-'))
    writeFileSync(join(work, 'report.html'), '<title>Report</title><a href="beside.html">Beside</a>')
    writeFileSync(join(work, 'beside.html'), '<title>Beside</title>')
    live = new Set(['ABC-1'])
    browsers = make()
  })
  afterEach(async () => {
    await browsers.close()
    for (const folder of [dir, work]) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('opens a watched tab again at the address it had last: a site and a file of the session', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await browsers.open(ONE, 'main', `${local.origin}/next`)
    await browsers.openFile(ONE, 'report', 'report.html')
    const file = await addressOf('report')
    await restart()
    expect(await browsers.list(ONE)).toEqual([expect.stringContaining('closed by a restart'), expect.stringContaining('closed by a restart')])

    const main = await browsers.watch(ONE, 'main', viewer().sink)
    const report = await browsers.watch(ONE, 'report', viewer().sink)
    expect(await addressOf('main')).toBe(`${local.origin}/next`)
    // The same site of the same token, so that a tab of the desktop app at this address works too.
    expect(await addressOf('report')).toBe(file)
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toContain(`report: ${file} "Report"`), 5_000)
    main.close()
    report.close()
  })

  it('brings back no tab that was closed on purpose', async () => {
    await browsers.open(ONE, 'mine', `${local.origin}/`)
    await browsers.open(ONE, 'theirs', `${local.origin}/`)
    // The site of this one closes the window it opened, as a sign-in window does.
    await browsers.open(ONE, 'shut', `${local.origin}/opens`)
    await browsers.act(ONE, 'shut', stepsOf([{ do: 'click', on: 'text=Open' }]))
    await browsers.closeTab(ONE, 'mine')
    await browsers.closeFor(tab('theirs'))
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toEqual([expect.stringContaining('shut: ')]), 5_000)
    await browsers.closeTab(ONE, 'shut')
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toEqual([]), 5_000)
    await restart()
    expect(await browsers.list(ONE)).toEqual([])
    for (const name of ['mine', 'theirs', 'shut', 'popup-1']) await expect(browsers.watch(ONE, name, viewer().sink)).rejects.toMatchObject({ notice: { code: 'browser.noTab' } })
  })

  it('brings back no tab whose page closed by itself right before the restart', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/opens`)
    await browsers.act(ONE, 'main', stepsOf([{ do: 'click', on: 'text=Open' }]))
    const left = [expect.stringContaining('main: ')]
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toEqual(left), 5_000)
    await browsers.close()
    // Past the look for a browser that died with its page, which comes after the stop.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    browsers = make()
    expect(await browsers.list(ONE)).toEqual(left)
  })

  it('does not bring back a tab closed by the person while it waited to be shown', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await restart()
    await browsers.closeFor(tab('main'))
    await expect(browsers.watch(ONE, 'main', viewer().sink)).rejects.toMatchObject({ notice: { code: 'browser.noTab' } })
    await expect(browsers.look(ONE, 'main', {})).rejects.toThrow('the person closed tab main')
  })

  it('tells whoever watches that it restarts, not that the tab was closed', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, told } = viewer()
    await browsers.watch(ONE, 'main', sink)
    await browsers.close()
    expect(told.ended).toEqual(notice('browser.restarting', { name: 'main' }))
    await expect(browsers.watch(ONE, 'main', sink)).rejects.toMatchObject({ notice: { code: 'browser.restarting' } })
    await expect(browsers.openFor(tab('main'), null)).rejects.toMatchObject({ notice: { code: 'browser.restarting' } })
  })

  it('tells the agent of the restart, and what became of its tab', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await restart()
    await expect(browsers.look(ONE, 'main', {})).rejects.toThrow(`restarted or its browser crashed, and tab main closed with it: nothing of this call was done. It was at ${local.origin}/`)
    // The person looks at it: it is there again, and the agent's refs are of the page before.
    const channel = await browsers.watch(ONE, 'main', viewer().sink)
    await expect(browsers.act(ONE, 'main', stepsOf([{ do: 'reload' }]))).rejects.toThrow('was opened again for the person')
    expect((await browsers.act(ONE, 'main', stepsOf([{ do: 'reload' }]))).failed).toBe(false)
    channel.close()
  })

  it('gives its name to no other tab while it waits to be shown', async () => {
    await browsers.openFor(tab(''), `${local.origin}/`)
    await restart()
    expect(await browsers.openFor(tab(''), `${local.origin}/next`)).toBe('tab-2')
  })

  it('forgets the tabs of a session that has ended', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await restart()
    live = new Set()
    await browsers.sweep()
    await browsers.sweep()
    await restart()
    live = new Set(['ABC-1'])
    expect(await browsers.list(ONE)).toEqual([])
  })

  it('says why a file that is gone does not open', async () => {
    await browsers.openFile(ONE, 'report', 'report.html')
    await restart()
    rmSync(join(work, 'report.html'))
    await expect(browsers.watch(ONE, 'report', viewer().sink)).rejects.toMatchObject({ notice: { code: 'browser.noFile', params: { file: 'report.html' } } })
  })
})
