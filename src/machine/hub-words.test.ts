import { describe, expect, it } from 'vitest'
import { HubWords } from './hub-words.js'
import { HUB_MAIL_EVENT } from './runner.js'

const mailOf = (sessionId: string) => ({ method: 'POST', path: `/api/sessions/${encodeURIComponent(sessionId)}/mail`, body: '{"event":"PostToolUse"}' }) as const

/** The link's end with an outbox: a post waits for `land`, which takes everything kept, or for `drop`, which takes nothing. */
function setup() {
  const seen: string[] = []
  const logs: string[] = []
  const disk = { full: false }
  let outbox: { seq: number; type: string; at: number }[] = []
  let last = 0
  const posts: (() => void)[] = []
  const drop = () => {
    for (const over of posts.splice(0)) over()
  }
  const words = new HubWords(
    {
      emit: async (type) => {
        if (disk.full) throw new Error('disk full')
        outbox.push({ seq: ++last, type, at: 0 })
        return last
      },
      flushed: () => (outbox.length === 0 ? Promise.resolve() : new Promise((resolve) => posts.push(resolve))),
      hook: async (request) => {
        seen.push(request.path)
        return { status: 200, body: '{"message":null}' }
      },
    },
    { eventsAfter: async (seq, limit) => outbox.filter((event) => event.seq > seq).slice(0, limit) },
    (line) => logs.push(line),
  )
  const land = () => {
    seen.push(...outbox.map((event) => event.type))
    outbox = []
    drop()
  }
  return { words, seen, logs, disk, land, drop }
}

const turn = () => new Promise((resolve) => setImmediate(resolve))

describe('HubWords', () => {
  it("holds the session's mail request until the hub took its words (BTN-2360)", async () => {
    const { words, seen, land } = setup()
    words.send('ABC-1', 's 1', 'Only the build folder.', [])
    const asked = words.hook(mailOf('s 1'))
    await turn()
    expect(seen).toEqual([])
    land()
    expect(await asked).toMatchObject({ status: 200 })
    expect(seen).toEqual([HUB_MAIL_EVENT, mailOf('s 1').path])
  })

  it("lets another session's mail and the session's other hooks through at once", async () => {
    const { words, seen } = setup()
    words.send('ABC-1', 's-1', 'Only the build folder.', [])
    const check = { method: 'GET', path: '/api/sessions/s-1/check' } as const
    await words.hook(mailOf('s-2'))
    await words.hook(check)
    expect(seen).toEqual([mailOf('s-2').path, check.path])
  })

  it('goes on after a post that broke, and holds the next request until the words are there', async () => {
    const { words, seen, land, drop } = setup()
    words.send('ABC-1', 's-1', 'Only the build folder.', [])
    const first = words.hook(mailOf('s-1'))
    await turn()
    drop()
    await first
    const second = words.hook(mailOf('s-1'))
    await turn()
    expect(seen).toEqual([mailOf('s-1').path])
    land()
    await second
    expect(seen).toEqual([mailOf('s-1').path, HUB_MAIL_EVENT, mailOf('s-1').path])
  })

  it('holds nothing when the words could not be kept, and says so in the log', async () => {
    const { words, seen, logs, disk } = setup()
    disk.full = true
    words.send('ABC-1', 's-1', 'Only the build folder.', [])
    await words.hook(mailOf('s-1'))
    expect(seen).toEqual([mailOf('s-1').path])
    expect(logs).toEqual([expect.stringContaining('ABC-1 did not go to the hub: disk full')])
  })
})
