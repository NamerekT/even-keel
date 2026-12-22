import { rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import { recordReader, type RecordHead, type TabFrame, type TabInput, type TabSink } from './browser/live.js'
import { fail, notice } from './notice/notice.js'
import { TabWatches } from './service/tab-watches.js'

const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })
const down: TabInput = { kind: 'mouse', type: 'down', x: 10, y: 20, button: 'left' }

describe("the page's end of a watched tab", () => {
  let fixture: Awaited<ReturnType<typeof serverFixture>>
  /** The tab of this test alone: the one before is let go of only after its test is over. `opening` holds a tab's opening. */
  let tab: { sink: TabSink | undefined; typed: TabInput[]; closed: number; opening: Promise<void> | undefined }

  beforeEach(async () => {
    const own: typeof tab = { sink: undefined, typed: [], closed: 0, opening: undefined }
    tab = own
    fixture = await serverFixture({
      tabs: {
        watches: new TabWatches(),
        place: async (session, name) => {
          if (session !== 's1') throw fail('browser.noSession', {})
          return {
            key: name,
            name,
            open: async (to) => {
              await own.opening
              own.sink = to
              return { input: (batch) => void own.typed.push(...batch), close: () => void own.closed++ }
            },
          }
        },
      },
    })
  })
  afterEach(async () => {
    fixture.server.closeAllConnections()
    await fixture.close()
    rmSync(fixture.publicDir, { recursive: true, force: true })
  })

  async function watch(session = 's1') {
    const stop = new AbortController()
    const response = await fetch(`${fixture.base}/api/tab/watch?session=${session}&tab=main`, { signal: stop.signal })
    const records: Array<RecordHead & { jpeg: string }> = []
    let over = false
    if (response.ok) {
      const read = recordReader((head, jpeg) => void records.push({ ...head, jpeg: Buffer.from(jpeg).toString() }))
      void (async () => {
        for await (const chunk of response.body!) read(chunk)
      })().catch(() => {}).finally(() => (over = true))
      await vi.waitFor(() => expect(records[0]?.watch).toBeDefined())
    }
    return { response, records, leave: () => stop.abort(), id: () => records[0]!.watch!, over: () => over }
  }
  const send = async (body: object) => {
    const response = await fetch(`${fixture.base}/api/tab/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: (await response.json()) as { gone?: boolean; notice?: { code: string } } }
  }

  it('sends the next frame only after the page confirmed the one before, and that one is the newest', async () => {
    const page = await watch()
    expect(page.response.headers.get('content-encoding')).toBeNull()
    void tab.sink!.frame(frame('a'))
    await vi.waitFor(() => expect(page.records).toHaveLength(2))
    void tab.sink!.frame(frame('b'))
    void tab.sink!.frame(frame('c'))
    expect(page.records[1]).toEqual({ n: 1, info: frame('a').info, jpeg: 'a' })
    expect(await send({ watch: page.id(), ack: 1 })).toEqual({ status: 200, body: {} })
    await vi.waitFor(() => expect(page.records).toHaveLength(3))
    expect(page.records[2]).toMatchObject({ n: 3, jpeg: 'c' })
  })

  it('passes the input on and lets go of what was held when the page leaves', async () => {
    const page = await watch()
    await send({ watch: page.id(), input: [down] })
    expect(tab.typed).toEqual([down])
    page.leave()
    await vi.waitFor(() => expect(tab.closed).toBe(1))
    expect(tab.typed[1]).toMatchObject({ kind: 'mouse', type: 'up', button: 'left', x: 10, y: 20 })
    expect(await send({ watch: page.id(), input: [down] })).toEqual({ status: 200, body: { gone: true } })
    expect(tab.typed).toHaveLength(2)
  })

  it('takes a long pasted text and refuses what is no input', async () => {
    const page = await watch()
    const text = 'я'.repeat(150_000)
    expect((await send({ watch: page.id(), input: [{ kind: 'text', text }] })).status).toBe(200)
    expect(tab.typed).toHaveLength(1)
    expect(tab.typed[0]).toMatchObject({ kind: 'text' })
    expect((tab.typed[0] as { text: string }).text === text).toBe(true)
    expect((await send({ watch: page.id(), input: [{ kind: 'mouse' }] })).status).toBe(400)
    expect((await send({ watch: page.id(), ack: 'one' })).status).toBe(400)
    expect(tab.typed).toHaveLength(1)
  })

  it('says why a tab is not shown before the first frame', async () => {
    const { response } = await watch('stranger')
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ notice: { code: 'browser.noSession' } })
  })

  it('tells the page why the tab is over and ends the stream', async () => {
    const page = await watch()
    tab.sink!.ended(notice('browser.tabClosed', { name: 'main' }))
    await vi.waitFor(() => expect(page.over()).toBe(true))
    expect(page.records.at(-1)).toMatchObject({ end: { code: 'browser.tabClosed' } })
  })

  it('closes with the event streams, and a tab still opening is refused then', async () => {
    const page = await watch()
    fixture.hub.closeAll()
    await vi.waitFor(() => expect(page.over()).toBe(true))
    await vi.waitFor(() => expect(tab.closed).toBe(1))

    let open = () => {}
    tab.opening = new Promise((resolve) => (open = resolve))
    const late = fetch(`${fixture.base}/api/tab/watch?session=s1&tab=other`)
    await vi.waitFor(() => expect(fixture.hub.size).toBe(0))
    await new Promise((resolve) => setTimeout(resolve, 50))
    fixture.hub.closeAll()
    open()
    expect(await (await late).json()).toMatchObject({ notice: { code: 'browser.channelLost' } })
    expect(tab.closed).toBe(2)
  })
})
