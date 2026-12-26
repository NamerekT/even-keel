// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import type { CommandTextHandle } from './CommandText.js'
import type { ReplyBlock } from './replyBlocks.js'
import type { RepliesHandle } from './useReplies.js'

vi.hoisted(() => {
  class Recorder {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = 'audio/webm'
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['sound']) })
      this.onstop?.()
    }
  }
  // The page asks what the browser can record once, as its modules load: a neighbour in the worker may have loaded them without a recorder.
  vi.resetModules()
  for (const [name, value] of Object.entries({ isSecureContext: true, AudioContext: class {}, AudioWorkletNode: class {}, MediaRecorder: Recorder })) vi.stubGlobal(name, value)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [] }) }, configurable: true })
})

import { dictationWays, type LiveTalkOptions } from '../live/dictation.js'
import { ComposerBox } from './ComposerBox.js'

const real = { ...dictationWays }
let host: HTMLElement
let root: Root
let blocks: ReplyBlock[]
let message: string
/** The live dictations begun, in their order. */
let lines: LiveTalkOptions[]
let answer: ((text: string) => void) | undefined
const talk = { hear: vi.fn(), stop: vi.fn(), close: vi.fn() }
const sent = vi.fn()
const replies = createRef<RepliesHandle>()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: { configurable: true, writable: true, value() {} },
    hidePopover: { configurable: true, writable: true, value() {} },
  })
  vi.clearAllMocks()
  lines = []
  answer = undefined
  dictationWays.microphone = async () => ({ stop: async () => {} })
  dictationWays.open = (options) => (lines.push(options), talk)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  Object.assign(dictationWays, real)
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
  Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
  vi.unstubAllGlobals()
})
afterAll(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices')
  vi.resetModules()
})

const does = (step: () => unknown) => act(async () => void (await step()))

async function show(way: object = { dictationLive: true }, start: ReplyBlock[] = []) {
  const snapshot = { state: { projectKeys: {}, config: { projects: {} }, ...way }, link: 'live' }
  const query = () => new Promise((resolve) => (answer = (text) => resolve({ text })))
  const source = { subscribe: () => () => {}, snapshot: () => snapshot, query } as unknown as LiveSource
  const command = createRef<CommandTextHandle>()
  const files: File[] = []
  const nothing = () => {}
  let put: (next: (now: ReplyBlock[]) => ReplyBlock[]) => void = nothing
  const onKeep = (block: ReplyBlock) => put((now) => (now.some((each) => each.id === block.id) ? now.map((each) => (each.id === block.id ? block : each)) : [...now, block]))
  const onDrop = (id: string) => put((now) => now.filter((each) => each.id !== id))
  function Chat() {
    const [now, set] = useState(start)
    const [text, setText] = useState('')
    put = set
    blocks = now
    message = text
    return createElement('form', { onSubmit: (event) => (event.preventDefault(), sent(text, now.map((each) => each.reply))) },
      createElement(ComposerBox, { command, text, files, sending: false, rows: 2, onText: setText, onFiles: nothing, onAttach: nothing, sendOff: false, replies: { blocks: now, onKeep, onDrop, handle: replies } }))
  }
  await does(() => root.render(createElement(LiveProvider, { source, children: createElement(Chat) })))
}
const open = () => does(() => replies.current!.open({ text: 'Run the tests first.', range: document.createRange() }))

const window_ = () => host.querySelector<HTMLElement>('.reply-editor')
const area = () => host.querySelector<HTMLTextAreaElement>('.reply-editor__text')!
const microphone = (where: string) => host.querySelector<HTMLButtonElement>(`${where} .chat__dictate`)!
const press = (where: string) => does(() => microphone(where).click())
const pressed = (where: string) => microphone(where).getAttribute('aria-pressed')
const says = (type: 'interim' | 'final', text: string) => does(() => lines.at(-1)!.onEvent({ type, text }))
const ends = () => does(() => lines.at(-1)!.onEvent({ type: 'end' }))
/** The key as a Russian layout gives it. */
async function key(target: Element, code: string, more: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: code === 'KeyM' ? 'ь' : code, code, bubbles: true, cancelable: true, ...more })
  await does(() => target.dispatchEvent(event))
  return event
}
const ctrlM = (target: Element) => key(target, 'KeyM', { ctrlKey: true })
const reply = (id: string, words: string): ReplyBlock => ({ id, kind: 'text', quote: 'Run the tests first.', reply: words })
const WINDOW = '.reply-editor'
const FIELD = '.chat__row'

describe('the microphone of the reply window', () => {
  it('writes at the caret, over text typed by hand, and leaves the caret behind the words', async () => {
    await show(undefined, [reply('a', 'Why? Later.')])
    await does(() => host.querySelector<HTMLButtonElement>('.chat__reply-open')!.click())
    area().setSelectionRange(4, 4)
    await press(WINDOW)
    await says('interim', 'not')
    await says('interim', 'not now')
    expect(area().value).toBe('Why? not now Later.')
    expect(area().selectionStart).toBe('Why? not now'.length)
    expect(document.activeElement).toBe(area())
    expect(message).toBe('')
  })

  it('Enter waits for the last words and adds the reply, nothing sent', async () => {
    await show()
    await open()
    await press(WINDOW)
    await says('interim', 'why')
    await key(area(), 'Enter')
    expect(window_()).not.toBeNull()
    expect(talk.stop).toHaveBeenCalledOnce()
    await says('final', 'Why first?')
    await ends()
    expect(window_()).toBeNull()
    expect(blocks.map((each) => each.reply)).toEqual(['Why first?'])
    expect(sent).not.toHaveBeenCalled()
  })

  it('Ctrl+Enter waits for them and sends the whole message with the reply in it, once', async () => {
    await show()
    await open()
    await press(WINDOW)
    await says('interim', 'why')
    await key(area(), 'Enter', { ctrlKey: true })
    expect(sent).not.toHaveBeenCalled()
    await says('final', 'Why first?')
    await ends()
    expect(sent.mock.calls).toEqual([['', ['Why first?']]])
  })

  it('stays open with what is written when the last words were lost', async () => {
    await show()
    await open()
    await press(WINDOW)
    await says('interim', 'why')
    await key(area(), 'Enter')
    await does(() => lines[0]!.onEvent({ type: 'end', notice: notice('request.noAnswer', {}) }))
    expect(area().value).toBe('why')
    expect(microphone(WINDOW).className).toContain('chat__dictate--problem')
  })

  it.each(['Escape', 'a press outside'])('%s turns it off and keeps what was said', async (way) => {
    await show()
    await open()
    await press(WINDOW)
    await says('interim', 'why first')
    if (way === 'Escape') await key(area(), 'Escape')
    else await does(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(window_()).toBeNull()
    expect(talk.close).toHaveBeenCalledOnce()
    expect(blocks.map((each) => each.reply)).toEqual(['why first'])
  })
})

describe('a recording whose words come after the window closed', () => {
  const RECORDS = { dictation: true }
  const closes = async () => {
    await press(WINDOW)
    await key(area(), 'Escape')
    await vi.waitFor(() => expect(answer).toBeDefined())
  }

  it('makes the reply that had no words yet', async () => {
    await show(RECORDS)
    await open()
    await closes()
    expect(blocks).toEqual([])
    await does(() => answer!('Why first?'))
    expect(blocks.map((each) => each.reply)).toEqual(['Why first?'])
  })

  it('goes to the end of a reply open again', async () => {
    await show(RECORDS, [reply('a', 'Later.')])
    const again = () => does(() => host.querySelector<HTMLButtonElement>('.chat__reply-open')!.click())
    await again()
    await closes()
    await again()
    await does(() => answer!('Why first?'))
    expect(area().value).toBe('Later. Why first?')
    await key(area(), 'Escape')
    expect(blocks.map((each) => each.reply)).toEqual(['Later. Why first?'])
  })

  it('does not bring back a reply dropped meanwhile: the person threw it away', async () => {
    await show(RECORDS, [reply('a', 'Later.')])
    await does(() => host.querySelector<HTMLButtonElement>('.chat__reply-open')!.click())
    await press(WINDOW)
    await does(() => host.querySelector<HTMLButtonElement>(`.reply-editor [aria-label="${t.session.chat.selection.remove}"]`)!.click())
    await vi.waitFor(() => expect(answer).toBeDefined())
    await does(() => answer!('Why first?'))
    expect(blocks).toEqual([])
  })
})

describe('one microphone at a time', () => {
  it("the window opening stops the field's dictation, whose last words stay in the field", async () => {
    await show()
    await press(FIELD)
    await says('interim', 'first')
    await open()
    expect(talk.stop).toHaveBeenCalledOnce()
    await says('final', 'First of all.')
    await ends()
    expect(message).toBe('First of all.')
    expect(area().value).toBe('')
  })
})

describe('Ctrl+M', () => {
  it('turns the microphone of the field on and off, wherever the focus is', async () => {
    await show()
    const event = await ctrlM(host.querySelector('.chat__text')!)
    expect(event.defaultPrevented).toBe(true)
    expect(pressed(FIELD)).toBe('true')
    await ctrlM(document.body)
    expect(talk.stop).toHaveBeenCalledOnce()
  })

  it('goes to the open window alone, with the focus out of it too', async () => {
    await show()
    await open()
    await ctrlM(document.body)
    expect(lines).toHaveLength(1)
    expect(pressed(WINDOW)).toBe('true')
    expect(pressed(FIELD)).toBe('false')
  })

  it('a held key presses once and is still not left to the browser', async () => {
    await show()
    await ctrlM(document.body)
    const event = await key(document.body, 'KeyM', { ctrlKey: true, repeat: true })
    expect(event.defaultPrevented).toBe(true)
    expect(pressed(FIELD)).toBe('true')
  })

  it.each(['no dictation', 'a dialog over the chat', 'a chat folded away'])('is left to the browser: %s', async (why) => {
    await show(why === 'no dictation' ? {} : undefined)
    if (why === 'a dialog over the chat') document.body.appendChild(document.createElement('dialog')).setAttribute('open', '')
    if (why === 'a chat folded away') host.setAttribute('inert', '')
    expect((await ctrlM(document.body)).defaultPrevented).toBe(false)
    expect(lines).toEqual([])
  })
})
