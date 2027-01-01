// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftKey } from './chatDraft.js'
import { FakeDraftDatabase } from './draftStorage.fixture.js'
import { placeBlock } from './placeBlock.fixture.js'
import type { ReplyBlock } from './replyBlocks.js'
import type { useChatDraft } from './useChatDraft.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const NOW = Date.parse('2026-12-20T12:00:00.000Z')
const HOUR = 3_600_000
const KEY = draftKey('p1', 'A-1')

let database: FakeDraftDatabase
let roots: Root[]
let field: ReturnType<typeof useChatDraft>

const settled = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)))

/** A fresh load of the page: its modules anew over the same browser storage, nothing of the page before told to close. */
async function load() {
  vi.resetModules()
  const module = await import('./useChatDraft.js')
  const Field = () => {
    field = module.useChatDraft({ project: 'p1', task: 'A-1' }, 's1')
    return null
  }
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  await act(async () => root.render(createElement(Field)))
  await settled()
}

/** The error of a request the service did not answer, of the page's own modules now. */
const lostLink = async () => (await import('../live/answer.js')).noAnswer()

const type = (text: string) => act(async () => field.setText(text))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const names = () => field.files.map((file) => file.name)
const record = (text: string, savedAt: number, more: object = {}) => database.drafts.set(KEY, { key: KEY, task: 'A-1', text, files: [], savedAt, ...more })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
  database = new FakeDraftDatabase()
  vi.stubGlobal('indexedDB', database.factory)
  localStorage.clear()
  roots = []
})

afterEach(async () => {
  await act(async () => roots.forEach((root) => root.unmount()))
  vi.useRealTimers()
})

describe('a reload', () => {
  it('keeps the text typed right before it, to the last letter, while the database has not got it', async () => {
    await load()
    await type('Hello')
    await wait(1_000)
    database.cutOff = true
    await type('Hello, wor')
    await type('Hello, world')
    await load()
    expect(field.text).toBe('Hello, world')
    database.cutOff = false
    await load()
    expect(database.drafts.get(KEY)).toMatchObject({ text: 'Hello, world' })
  })

  it.each([['pagehide', () => window], ['visibilitychange', () => document]] as const)('saves the draft to the database on %s without waiting', async (name, target) => {
    await load()
    await type('Hello')
    expect(database.drafts.size).toBe(0)
    target().dispatchEvent(new Event(name))
    await settled()
    expect(database.drafts.get(KEY)).toMatchObject({ text: 'Hello' })
  })

  it('keeps a file attached right before it and the text typed after', async () => {
    await load()
    await act(async () => field.attach([new File(['x'], 'one.txt')]))
    await settled()
    database.cutOff = true
    await type('see the file')
    await load()
    expect(field.text).toBe('see the file')
    expect(names()).toEqual(['one.txt'])
  })

  it('leaves out a file a message does not take beside those in it, and says which (BTN-2798)', async () => {
    const sized = (name: string, size: number) => Object.defineProperty(new File(['x'], name), 'size', { value: size })
    await load()
    await act(async () => field.attach([new File(['x'], 'one.txt')]))
    const { MESSAGE_FILES_BYTES } = await import('./fileCopy.js')
    await act(async () => field.attach([sized('film.mp4', MESSAGE_FILES_BYTES), new File(['y'], 'two.txt')]))
    await settled()
    expect(names()).toEqual(['one.txt', 'two.txt'])
    expect(field.failure).toMatchObject({ code: 'file.overLimit', params: { name: 'film.mp4' } })
    await act(async () => field.attach([new File(['z'], 'three.txt')]))
    expect(field.failure).toBeUndefined()
  })

  it('gives back files that stay readable once their record is written over, as WebKit drops the bytes with it', async () => {
    const kept = [new File(['1'], 'one.txt'), new File(['2'], 'letter.txt')]
    const [one, letter] = kept
    record('to send', NOW - HOUR, { files: [one], recovery: { uploads: [{ session: 's1', text: '', files: [letter], at: NOW }], restored: [] } })
    await load()
    for (const file of kept) file.arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotReadableError'))
    await type('to send, more')
    await wait(1_000)
    const bytes = async (file: File) => Buffer.from(await file.arrayBuffer()).toString()
    expect(await bytes(field.files[0]!)).toBe('1')
    expect(await bytes(field.recovery!.uploads[0]!.files[0]!)).toBe('2')
  })

  it('does not bring back a file taken out right before it', async () => {
    record('two files', NOW - HOUR, { files: [new File(['1'], 'one.txt'), new File(['2'], 'two.txt')] })
    await load()
    database.cutOff = true
    await act(async () => field.setFiles((now) => now.slice(1)))
    await load()
    expect(names()).toEqual(['two.txt'])
  })

  it('brings back neither a sent message nor an erased one', async () => {
    record('to send', NOW - HOUR, { files: [new File(['1'], 'one.txt')] })
    await load()
    database.cutOff = true
    await act(async () => void (await field.send(async () => {})))
    await load()
    expect([field.text, names()]).toEqual(['', []])

    database.cutOff = false
    await type('to erase')
    await wait(1_000)
    database.cutOff = true
    await type('')
    await load()
    expect(field.text).toBe('')
  })

  it('shows a refused send with its reason though the database did not get it', async () => {
    await load()
    await type('refused')
    database.cutOff = true
    await act(async () => void (await field.send(async () => Promise.reject(new Error('no')))))
    const { failure } = field
    expect(failure).toBeDefined()
    await load()
    expect(field.text).toBe('refused')
    expect(field.failure).toEqual(failure)
  })
})

describe('the copy of the text and the database', () => {
  it('goes by the newer one', async () => {
    await load()
    await type('typed here')
    await wait(1_000)
    record('newer', Date.now() + HOUR)
    await load()
    expect(field.text).toBe('newer')
    record('older', NOW - HOUR)
    await type('typed again')
    await load()
    expect(field.text).toBe('typed again')
  })

  it('leaves nothing behind once the draft is sent and the database knows it', async () => {
    await load()
    await type('to send')
    await wait(1_000)
    await act(async () => void (await field.send(async () => {})))
    await settled()
    expect(database.drafts.size).toBe(0)
    expect(localStorage.length).toBe(0)
  })
})

describe('a database that fails', () => {
  it.each(['open', 'read'] as const)('keeps the text and its copy when it fails to %s', async (failing) => {
    await load()
    await type('Hello')
    await wait(1_000)
    database.failing = failing
    await load()
    expect(field.text).toBe('Hello')
    await load()
    expect(field.text).toBe('Hello')
    database.failing = null
    await load()
    expect(field.text).toBe('Hello')
    expect(database.drafts.get(KEY)).toMatchObject({ text: 'Hello' })
  })

  it('keeps the text over a write that fails at its commit', async () => {
    record('before', NOW - HOUR)
    await load()
    database.failing = 'write'
    await type('after')
    await wait(1_000)
    await load()
    expect(field.text).toBe('after')
  })

  it('keeps a sent message sent when the database cannot forget it', async () => {
    record('to send', NOW - HOUR)
    await load()
    database.failing = 'write'
    await act(async () => void (await field.send(async () => {})))
    await load()
    expect(field.text).toBe('')
  })

  it('opens the database again after a failure', async () => {
    database.failing = 'open'
    await load()
    database.failing = null
    await type('Hello')
    await wait(1_000)
    expect(database.drafts.get(KEY)).toMatchObject({ text: 'Hello' })
  })
})

describe('the reply blocks', () => {
  const reply = (id: string, reply: string): ReplyBlock => ({ id, kind: 'text', quote: `Point ${id}`, reply })
  const one = reply('1', 'yes')
  const two = reply('2', 'no')
  const keep = (...blocks: ReplyBlock[]) => act(async () => blocks.forEach((each) => field.keepBlock(each)))
  const refuse = () => act(async () => void (await field.send(async () => Promise.reject(new Error('no')))))

  it('go out as one message with the text over them, and leave the field with it', async () => {
    await load()
    await type('In one edit')
    await keep(one, two)
    expect(field.message).toBe('In one edit\n\n> Point 1\n\nyes\n\n> Point 2\n\nno')
    const post = vi.fn(async (_message: { text: string }) => {})
    await act(async () => void (await field.send(post)))
    expect(post.mock.calls[0]![0].text).toBe('In one edit\n\n> Point 1\n\nyes\n\n> Point 2\n\nno')
    expect([field.text, field.blocks]).toEqual(['', []])
    await settled()
    expect([database.drafts.size, localStorage.length]).toEqual([0, 0])
  })

  it('change in place and go one by one', async () => {
    await load()
    await keep(one, two, { ...one, reply: 'rather not' })
    expect(field.blocks).toEqual([{ ...one, reply: 'rather not' }, two])
    await act(async () => field.dropBlock('1'))
    expect(field.blocks).toEqual([two])
  })

  it('outlive a reload, with the database cut off and without it', async () => {
    await load()
    database.cutOff = true
    await keep(one)
    await load()
    expect(field.blocks).toEqual([one])
    database.cutOff = false
    await keep(two)
    await wait(1_000)
    localStorage.clear()
    await load()
    expect([field.text, field.blocks]).toEqual(['', [one, two]])
  })

  it('come back as blocks after a refused send, before those added meanwhile', async () => {
    await load()
    await type('In one edit')
    await keep(one)
    let refused!: (reason: Error) => void
    let sending!: Promise<unknown>
    await act(async () => void (sending = field.send(() => new Promise((_, reject) => (refused = reject)))))
    expect(field.blocks).toEqual([])
    await keep(two)
    await act(async () => {
      refused(new Error('no'))
      await sending
    })
    expect([field.text, field.blocks]).toEqual(['In one edit', [one, two]])
    await load()
    expect(field.blocks).toEqual([one, two])
  })

  it('keep the id of a send without an answer until one of them changes', async () => {
    const ids: string[] = []
    const lost = () => act(async () => void (await field.send(async (_message, id) => {
      ids.push(id)
      throw await lostLink()
    })))
    await load()
    await keep(one)
    await lost()
    await lost()
    await keep({ ...one, reply: 'rather not' })
    await lost()
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
  })

  it('go from the field once the message that seemed lost shows in the feed', async () => {
    await load()
    await keep(one)
    await act(async () => void (await field.send(async () => Promise.reject(await lostLink()))))
    const landed = field.landing()!
    await keep(two)
    await act(async () => landed())
    expect(field.blocks).toEqual([two])
  })

  it('stay under the answer of a question card and after its refusal', async () => {
    await load()
    await keep(one)
    await act(async () => void (await field.send(async () => {}, false, true)))
    expect(field.blocks).toEqual([one])
    await refuse()
    expect(field.blocks).toEqual([one])
  })

  it('send the pictures of the places after the files, and take them back into the blocks after a refusal', async () => {
    const [left, wider] = [placeBlock('a', 'left'), placeBlock('b', 'wider')]
    const notes = new File(['x'], 'notes.txt')
    await load()
    await act(async () => field.setFiles(() => [notes]))
    await keep(left, one, wider)
    expect(field.outgoing.map(({ name }) => name)).toEqual(['notes.txt', 'page-a.jpg', 'page-b.jpg'])
    const post = vi.fn(async (_message: { files: File[] }) => Promise.reject(new Error('no')))
    await act(async () => void (await field.send(post)))
    expect(post.mock.calls[0]![0].files).toEqual([notes, left.shot, wider.shot])
    expect([field.files, field.blocks]).toEqual([[notes], [left, one, wider]])
  })

  it('keep a picture in the database alone and find it again after a reload', async () => {
    await load()
    await keep(placeBlock('a', ''))
    await settled()
    expect(database.drafts.get(KEY)).toMatchObject({ blocks: [{ id: 'a', shot: expect.any(File) }] })
    expect(Object.values(localStorage).join()).not.toContain('shot":{')
    database.cutOff = true
    await keep(placeBlock('a', 'left', false))
    await load()
    expect(field.blocks).toMatchObject([{ id: 'a', reply: 'left', shot: expect.any(File) }])
  })
})
