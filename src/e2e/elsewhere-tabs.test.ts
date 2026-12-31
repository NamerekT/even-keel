import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bytes, hashOf } from '../browser/files.fixture.js'
import { recordReader, type FilesState, type FileUpload, type RecordHead, type TabInput, type TabSink, type TabTarget } from '../browser/live.js'
import type { Cast } from '../browser/mirror-shape.js'
import { PART_BYTES } from '../machine/carried-file.js'
import type { Notice } from '../notice/notice.js'
import { commitAndMerge, Gate } from './agent.fixture.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

/** A tab of a session on a machine elsewhere, watched from the page over the real link (BTN-2208); the browser is the test's. */
describe('a watched tab of a machine elsewhere', { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    elsewhere = new Elsewhere(run)
  })
  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const chain = () => run.service.dispatcher.state.active.find((each) => each.project === PROJECT_ID)
  const base = () => `http://${run.service.listen.host}:${run.service.listen.port}`
  const address = (sessionId: string) => `${base()}/api/tab/watch?session=${sessionId}&tab=main`

  /** The page's answer, the clock going on meanwhile. */
  async function done<T>(answer: Promise<T>, what: string): Promise<T> {
    let over = false
    void answer.catch(() => {}).finally(() => (over = true))
    await run.until(() => over, what, { step: 100 })
    return answer
  }

  async function refusedWatch(sessionId: string): Promise<Notice | undefined> {
    let said: Notice | undefined
    void fetch(address(sessionId)).then(async (response) => (said = ((await response.json()) as { notice: Notice }).notice))
    await run.until(() => said !== undefined, 'the watch refused', { step: 100 })
    return said
  }

  it('shows the tab of a task there and takes the input, names why it cannot, and refuses once the task is closed', async () => {
    const open = new Gate()
    const merge = commitAndMerge('ABC-1.txt')
    run.agent.script('ABC-1', async (turn) => {
      await turn.park(open)
      return merge(turn)
    })
    run.board.add('ABC-1')
    await run.start(() => elsewhere.prepare())
    const machine = await elsewhere.join()
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    await run.until(() => run.service.getState().jobs?.find((job) => job.kind === 'machine' && job.project === PROJECT_ID)?.done === true, 'the machine connected', { step: 500 })
    const { machines } = await run.answer<{ machines: { id: string; own: boolean }[] }>('machines/pool', { project: PROJECT_ID })
    await run.post('machines/enable', { project: PROJECT_ID, machine: machines.find((row) => row.own)!.id, enabled: false })
    await run.startChain(PROJECT_ID)
    const launch = () => run.agent.calls.find((call) => call.kind === 'launch' && call.task === 'ABC-1')
    await run.until(() => launch() !== undefined && run.service.machineLink.network.holderOf(launch()!.sessionId) === machine, 'the machine holds the session')
    const { sessionId } = launch()!

    expect(await refusedWatch(sessionId)).toMatchObject({ code: 'browser.noTab', params: { name: 'main' } })
    expect(await refusedWatch('11111111-1111-4111-8111-111111111111')).toMatchObject({ code: 'browser.noSession' })

    const asked: TabTarget[] = []
    const typed: TabInput[] = []
    const given: Array<FileUpload & { hash: string }> = []
    const chosen: string[][] = []
    const casts: Cast[] = []
    let sink: TabSink | undefined
    let closed = 0
    vi.spyOn(elsewhere.host.packages, 'watchTab').mockImplementation(async (tab, to) => {
      asked.push(tab)
      sink = to
      return {
        input: (batch) => void typed.push(...batch),
        upload: async (file, body) => {
          given.push({ ...file, hash: await hashOf(body) })
          return 'file-7'
        },
        choose: async (ask, ids) => void chosen.push([ask, ...ids]),
        cast: (next) => void casts.push(next),
        asset: async (url) => (url.endsWith('/a.png') ? { type: 'image/png', body: Buffer.from('a picture') } : undefined),
        close: () => void closed++,
      }
    })
    const watched = (query = '') => {
      const records: Array<RecordHead & { jpeg: string }> = []
      const stop = new AbortController()
      void fetch(address(sessionId) + query, { signal: stop.signal }).then(async (response) => {
        const read = recordReader((head, jpeg) => void records.push({ ...head, jpeg: Buffer.from(jpeg).toString() }))
        for await (const chunk of response.body!) read(chunk)
      }).catch(() => {})
      return { records, stop }
    }
    const { records, stop } = watched()
    await run.until(() => records.length === 1, 'the tab open', { step: 100 })
    expect(asked).toEqual([{ project: PROJECT_ID, task: 'ABC-1', name: 'main' }])

    void sink!.frame({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from('a') })
    await run.until(() => records.length === 2, 'the frame on the page', { step: 100 })
    expect(records[1]).toEqual({ n: 1, info: { width: 800, height: 600, scale: 1 }, jpeg: 'a' })
    const down: TabInput = { kind: 'mouse', type: 'down', x: 3, y: 4, button: 'left' }
    expect(await run.answer('tab/input', { watch: records[0]!.watch, ack: 1, input: [down] })).toEqual({})
    await run.until(() => typed.length === 1, 'the click on the machine', { step: 100 })
    expect(typed).toEqual([down])

    const files: FilesState = { ask: { id: 'ask-1', multiple: false, accept: '' }, saved: [] }
    sink!.files(files)
    await run.until(() => records.length === 3, 'the choice of files on the page', { step: 100 })
    expect(records[2]).toMatchObject({ files })
    const large = [...bytes(PART_BYTES + 5)]
    const watch = records[0]!.watch!
    expect(await done(fetch(`${base()}/api/tab/file?${new URLSearchParams({ watch, ask: 'ask-1', name: 'a.bin' })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.concat(large) }).then((response) => response.json()), 'the file taken')).toEqual({ file: 'file-7' })
    expect(given).toEqual([{ ask: 'ask-1', name: 'a.bin', size: PART_BYTES + 5, hash: await hashOf(large) }])
    expect(await done(run.answer('tab/files', { watch, ask: 'ask-1', files: ['file-7'] }), 'the choice taken')).toEqual({})
    expect(chosen).toEqual([['ask-1', 'file-7']])

    // Another page draws the same tab from its markup (BTN-2369).
    const mirror = watched('&as=mirror')
    await run.until(() => casts.length === 1, 'the wish for the mirror on the machine', { step: 100 })
    expect(casts).toEqual([{ picture: true, mirror: true, full: true }])
    const head = { doc: 'd1', full: true, width: 800, height: 600, dark: true }
    void sink!.mirror!({ ...head, body: Buffer.from('the page') })
    await run.until(() => mirror.records.some((record) => record.mirror !== undefined), 'the mirror on the page', { step: 100 })
    expect(mirror.records.find((record) => record.mirror !== undefined)).toEqual({ n: 1, mirror: head, jpeg: 'the page' })
    const { assets } = mirror.records.find((record) => record.watch !== undefined)!
    const asset = (name: string) => done(fetch(`${base()}/api/tab/asset?${new URLSearchParams({ k: assets!, d: '1', u: `https://example.com/${name}` })}`, { headers: { origin: 'null' } }).then(async (response) => [response.status, await response.text()]), 'the asset')
    expect(await asset('a.png')).toEqual([200, 'a picture'])
    expect(await asset('b.png')).toEqual([404, ''])
    mirror.stop.abort()
    await run.until(() => casts.length === 2, 'the mirror over', { step: 100 })
    expect(casts[1]).toEqual({ picture: true, mirror: false })

    const path = join(elsewhere.dir, 'saved.bin')
    writeFileSync(path, Buffer.concat(large))
    const saved = vi.spyOn(elsewhere.host.packages, 'tabDownload').mockResolvedValue({ path, name: 'saved.bin' })
    // The hub gives only a file the machine has told of (BTN-2479).
    vi.spyOn(elsewhere.host.packages, 'tabDownloads').mockReturnValue([{ id: 'd1', project: PROJECT_ID, chat: 'ABC-1', name: 'saved.bin', site: 'example.com', by: 'agent', at: 1, size: PART_BYTES + 5, state: 'ready' }])
    let listed = 0
    let asking = false
    await run.until(() => {
      if (!asking) {
        asking = true
        void fetch(`${base()}/api/tab/downloads?session=${sessionId}`).then(async (response) => {
          listed = ((await response.json()) as { total?: number }).total ?? 0
          asking = false
        })
      }
      return listed === 1
    }, 'the file in the list', { step: 500 })
    const download = await done(fetch(`${base()}/api/tab/download?session=${sessionId}&id=d1`).then(async (response) => ({ headers: response.headers, hash: await hashOf(response.body!) })), 'the download')
    expect(download.hash).toBe(await hashOf(large))
    expect(download.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''saved.bin")
    expect(saved).toHaveBeenCalledWith(PROJECT_ID, 'ABC-1', 'd1')

    const show = vi.spyOn(elsewhere.host.packages, 'showFile').mockResolvedValue('report')
    expect(await done(run.answer('tab/open', { session: sessionId, file: 'report/index.html' }), 'the file open')).toEqual({ tab: 'report' })
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ project: PROJECT_ID, task: 'ABC-1' }), 'report/index.html')
    const warm = vi.spyOn(elsewhere.host.packages, 'warmBrowser').mockReturnValue(undefined)
    expect(await done(run.answer('tab/warm', { session: sessionId }), 'the browser asked for ahead')).toEqual({})
    expect(warm).toHaveBeenCalledWith(PROJECT_ID)
    const close = vi.spyOn(elsewhere.host.packages, 'closeTab').mockResolvedValue(undefined)
    expect(await done(run.answer('tab/close', { session: sessionId, tab: 'popup-1' }), 'the tab closed')).toEqual({})
    expect(close).toHaveBeenCalledWith({ project: PROJECT_ID, task: 'ABC-1', name: 'popup-1' })
    // Its sign-ins are read and ended there, the marks to keep are the hub's (BTN-2704).
    const rows = [{ site: 'example.com', addresses: ['example.com'], openedAt: 1, open: true }]
    vi.spyOn(elsewhere.host.packages, 'browserSites').mockResolvedValue(rows)
    const signedOut = vi.spyOn(elsewhere.host.packages, 'signOutBrowser').mockResolvedValue(undefined)
    const sites = () => done(fetch(`${base()}/api/tab/sites?session=${sessionId}`).then((response) => response.json()), 'the sites')
    expect(await sites()).toMatchObject({ sites: rows })
    expect(await done(run.answer('tab/keep', { session: sessionId, site: 'example.com', keep: true }), 'the mark')).toEqual({})
    expect(await done(run.answer('tab/sign-out', { session: sessionId }), 'the sign-out')).toEqual({})
    expect(signedOut).toHaveBeenCalledWith(PROJECT_ID, { keep: ['example.com'] })
    stop.abort()
    await run.until(() => closed === 1, 'the tab let go', { step: 100 })
    expect(typed[1]).toMatchObject({ kind: 'mouse', type: 'up', button: 'left' })

    // A tab closed while the machine is off the link is closed there once it is back (BTN-2623).
    elsewhere.offLink()
    await run.until(() => !run.service.machineLink.network.connected(machine), 'the machine off the link', { step: 100 })
    close.mockClear()
    expect(await done(run.answer('tab/close', { session: sessionId, tab: 'popup-2' }), 'the close taken')).toEqual({})
    // Whether the task is closed is a question to its machine: nothing of the page waits for it (BTN-2624).
    expect(await refusedWatch(sessionId)).toMatchObject({ code: 'browser.machineOffline' })
    expect(await done(run.refused('tab/open', { session: sessionId }), 'the open refused')).toMatchObject({ code: 'browser.machineOffline' })
    expect(await done(fetch(`${base()}/api/tab/downloads?session=${sessionId}`).then((response) => response.status), 'the list of files')).toBe(200)
    const reply = { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: null, answers: {}, text: 'Go on' }
    expect(await done(run.refused('session/answer', reply), 'the reply refused')).toMatchObject({ code: 'answer.machineOffline', params: { task: 'ABC-1' } })
    await elsewhere.backOnLink()
    await run.until(() => close.mock.calls.length > 0, 'the close on the machine', { step: 100 })
    expect(close).toHaveBeenCalledWith({ project: PROJECT_ID, task: 'ABC-1', name: 'popup-2' })

    open.open()
    await run.until(() => run.board.status('ABC-1') === 'Done' && chain() === undefined, 'ABC-1 done, the chain over', { limitMs: 10 * 60_000 })
    expect(await refusedWatch(sessionId)).toMatchObject({ code: 'answer.closed' })
  })
})
