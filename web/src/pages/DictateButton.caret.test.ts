// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'

const browser = vi.hoisted(() => {
  class Recognizer {
    static last: Recognizer
    onresult?: (event: { results: { transcript: string }[][] }) => void
    onend?: () => void
    constructor() {
      Recognizer.last = this
    }
    start() {}
    stop() {
      this.onend?.()
    }
    abort() {
      this.onend?.()
    }
  }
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
  Object.assign(window, { isSecureContext: true, AudioContext: class {}, AudioWorkletNode: class {}, MediaRecorder: Recorder, SpeechRecognition: Recognizer })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [] }) }, configurable: true })
  return { Recognizer }
})
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../ui/Tipped.js', () => ({ Tipped: (props: { children: unknown }) => props.children }))

import { dictationWays, type LiveTalkOptions } from '../live/dictation.js'
import { DictateButton } from './DictateButton.js'

const real = { ...dictationWays }
let host: HTMLElement
let root: Root
let line: LiveTalkOptions
let answer: ((text: string) => void) | undefined
let type: (text: string) => void
let sent: string[]

function Chat({ draft }: { draft: string }) {
  const [text, setText] = useState(draft)
  type = setText
  return createElement(
    'form',
    { onSubmit: (event: { preventDefault(): void }) => (event.preventDefault(), void sent.push(text)) },
    createElement('textarea', { className: 'chat__text', value: text, onChange: () => {} }),
    createElement(DictateButton, { text, onText: setText, sending: false }),
  )
}

const does = (step: () => unknown) => act(async () => void (await step()))
const field = () => host.querySelector('textarea')!
const press = () => does(() => host.querySelector('button')!.click())

async function show(draft: string, state: object) {
  const snapshot = { state: { projectKeys: {}, config: { projects: {} }, ...state }, link: 'live' }
  const query = () => new Promise((resolve) => (answer = (text) => resolve({ text })))
  const source = { subscribe: () => () => {}, snapshot: () => snapshot, query } as unknown as LiveSource
  await does(() => root.render(createElement(LiveProvider, { source, children: createElement(Chat, { draft }) })))
}
/** The person's own caret or selection. */
function put(start: number, end = start) {
  field().focus()
  field().setSelectionRange(start, end)
}
/** The field with its selection in brackets. */
const seen = () => {
  const { value, selectionStart, selectionEnd } = field()
  return `${value.slice(0, selectionStart)}[${value.slice(selectionStart, selectionEnd)}]${value.slice(selectionEnd)}`
}

/** Each way of dictation: what the page is told of it, and one phrase said from the press to the stop. */
const ways = {
  live: {
    state: { dictationLive: true },
    say: async (text: string) => {
      await does(() => line.onEvent({ type: 'interim', text: text.slice(0, 2) }))
      await does(() => line.onEvent({ type: 'final', text }))
      await does(() => line.onEvent({ type: 'end' }))
    },
  },
  recording: {
    state: { dictation: true },
    say: async (text: string) => {
      answer = undefined
      await press()
      await vi.waitFor(() => expect(answer).toBeDefined())
      await does(() => answer!(text))
    },
  },
  browser: {
    state: {},
    say: async (text: string) => {
      await does(() => browser.Recognizer.last.onresult!({ results: [[{ transcript: text.slice(0, 2) }]] }))
      await does(() => browser.Recognizer.last.onresult!({ results: [[{ transcript: text }]] }))
      await press()
    },
  },
}

beforeEach(() => {
  sent = []
  answer = undefined
  dictationWays.microphone = async () => ({ stop: async () => {} })
  dictationWays.open = (options) => ((line = options), { hear: () => {}, stop: () => {}, close: () => {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(dictationWays, real)
})

describe.each(Object.entries(ways))('dictation, %s', (_, { state, say }) => {
  it('writes at the caret and leaves it behind the words, for the next press too', async () => {
    await show('One. Four.', state)
    put(4)
    await press()
    await say('Two.')
    expect(seen()).toBe('One. Two.[] Four.')
    await press()
    await say('Three.')
    expect(seen()).toBe('One. Two. Three.[] Four.')
  })

  it('writes over the selection', async () => {
    await show('Open the old file', state)
    put(5, 12)
    await press()
    await say('a new')
    expect(seen()).toBe('Open a new[] file')
  })

  it('writes at the end of a field that never had a caret, whatever the browser tells of it', async () => {
    await show('A draft.', state)
    field().setSelectionRange(0, 0)
    await press()
    await say('More.')
    expect(seen()).toBe('A draft. More.[]')
  })

  it('writes at the last caret of a field the focus has left', async () => {
    await show('One. Three.', state)
    put(4)
    field().blur()
    await press()
    await say('Two.')
    expect(seen()).toBe('One. Two.[] Three.')
  })

  it('writes where the press found the caret, and lets the one put elsewhere be', async () => {
    await show('One. Three.', state)
    put(4)
    await press()
    put(1)
    await say('Two.')
    expect(seen()).toBe('O[]ne. Two. Three.')
  })
})

it('a recording goes to its place in a text edited meanwhile', async () => {
  await show('One. Three.', ways.recording.state)
  put(4)
  await press()
  await does(() => type('Number one. Three.'))
  await ways.recording.say('Two.')
  expect(field().value).toBe('Number one. Two. Three.')
})

const send = () => does(() => host.querySelector('form')!.requestSubmit())

it('a message sent during a recording waits for its text', async () => {
  await show('Do this:', ways.recording.state)
  await press()
  await send()
  await vi.waitFor(() => expect(answer).toBeDefined())
  expect(sent).toEqual([])
  await does(() => answer!('run the tests.'))
  expect(sent).toEqual(['Do this: run the tests.'])
})

it("a message sent while the browser listens goes with the recognizer's last words", async () => {
  await show('', ways.browser.state)
  await press()
  const heard = browser.Recognizer.last
  await does(() => heard.onresult!({ results: [[{ transcript: 'run' }]] }))
  heard.stop = () => {}
  await send()
  expect(sent).toEqual([])
  await does(() => {
    heard.onresult!({ results: [[{ transcript: 'Run the tests.' }]] })
    heard.onend!()
  })
  expect(sent).toEqual(['Run the tests.'])
})

it('a second press while the browser still asks for the microphone calls the recording off', async () => {
  const track = { stop: vi.fn() }
  let allow!: (stream: unknown) => void
  const ask = vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockReturnValue(new Promise((resolve) => (allow = resolve as typeof allow)))
  await show('', ways.recording.state)
  await press()
  await press()
  expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe('false')
  await does(() => allow({ getTracks: () => [track] }))
  expect(track.stop).toHaveBeenCalledOnce()
  expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe('false')
  ask.mockRestore()
})

it("typing stops the browser's recognition and stays", async () => {
  await show('One. Three.', ways.browser.state)
  put(4)
  await press()
  await does(() => browser.Recognizer.last.onresult!({ results: [[{ transcript: 'two' }]] }))
  expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe('true')
  await does(() => type('One. two! Three.'))
  expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe('false')
  expect(field().value).toBe('One. two! Three.')
})
