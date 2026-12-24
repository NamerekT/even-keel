// @vitest-environment happy-dom
import { act, createElement, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { notice, type Notice } from '../../../src/notice/notice.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'

vi.hoisted(() => {
  Object.assign(window, { isSecureContext: true, AudioContext: class {}, AudioWorkletNode: class {} })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => {} }, configurable: true })
})
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let tip: string
vi.mock('../ui/Tipped.js', () => ({ Tipped: (props: { tip: ReactNode; children: unknown }) => ((tip = renderToStaticMarkup(props.tip)), props.children) }))

import { dictationWays, type LiveTalkOptions } from '../live/dictation.js'
import { DictateButton } from './DictateButton.js'

const real = { ...dictationWays }
const state = { dictationLive: true, projectKeys: { p1: 'ABC' }, config: { projects: { p1: { name: 'Demo Shop' } } } }
const snapshot = { state, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource

let host: HTMLElement
let root: Root
let line: LiveTalkOptions
let sent: string[]
let hear: (sound: Uint8Array<ArrayBuffer>) => void
let put: (text: string) => void
const talk = { hear: vi.fn(), stop: vi.fn(), close: vi.fn() }
const microphone = { stop: vi.fn(async () => {}) }

function Chat({ draft }: { draft: string }) {
  const [text, setText] = useState('')
  put = setText
  return createElement(
    'form',
    { onSubmit: (event: { preventDefault(): void }) => (event.preventDefault(), void sent.push(text)) },
    createElement('textarea', { className: 'chat__text', value: text, onChange: (event: { target: { value: string } }) => setText(event.target.value) }),
    createElement(DictateButton, { key: 'same', project: 'p1', text, onText: draft === 'other' ? other : setText, sending: false }),
  )
}
const other = () => {}

const does = (step: () => unknown) => act(async () => void (await step()))
const show = (draft = 'own') => does(() => root.render(createElement(LiveProvider, { source, children: createElement(Chat, { draft }) })))
const button = () => host.querySelector<HTMLButtonElement>('button')!
const field = () => host.querySelector('textarea')!
const press = () => does(() => button().click())
const says = (type: 'interim' | 'final', text: string) => does(() => line.onEvent({ type, text }))
const ends = (why?: Notice) => does(() => line.onEvent({ type: 'end', ...(why && { notice: why }) }))

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(Date.now() + 3_600_000)
  sent = []
  vi.clearAllMocks()
  dictationWays.microphone = async (given) => ((hear = given), microphone)
  dictationWays.open = (options) => ((line = options), talk)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await show()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(dictationWays, real)
  vi.useRealTimers()
})

it('writes the words as they come, stops at the second press and takes the last ones', async () => {
  await does(() => put('Do this:'))
  await press()
  expect(line.words).toEqual(['Demo Shop', 'ABC'])
  expect(button().textContent).toBe('0:00')
  hear(new Uint8Array(2))
  expect(talk.hear).toHaveBeenCalledOnce()
  await says('interim', 'open')
  await says('interim', 'open the')
  expect(field().value).toBe('Do this: open the')
  await press()
  expect(microphone.stop).toHaveBeenCalledOnce()
  expect(talk.stop).toHaveBeenCalledOnce()
  expect(button().getAttribute('aria-busy')).toBe('true')
  await says('final', 'Open the worktree.')
  await ends()
  expect(field().value).toBe('Do this: Open the worktree.')
  expect(button().getAttribute('aria-busy')).toBe('false')
})

it('keeps what the person writes meanwhile, and the caret in it', async () => {
  await press()
  await says('final', 'One.')
  await says('interim', 'two')
  await does(() => put('Number one. two'))
  field().focus()
  field().setSelectionRange(3, 3)
  await says('interim', 'two three')
  expect(field().value).toBe('Number one. two three')
  expect(field().selectionStart).toBe(3)
})

it('two events before one drawing are no edit', async () => {
  await press()
  await does(() => {
    line.onEvent({ type: 'interim', text: 'one' })
    line.onEvent({ type: 'final', text: 'One.' })
    line.onEvent({ type: 'interim', text: 'two' })
  })
  await says('interim', 'two three')
  expect(field().value).toBe('One. two three')
})

it('a message sent meanwhile waits for the last words', async () => {
  await press()
  await says('interim', 'send')
  await does(() => host.querySelector('form')!.requestSubmit())
  expect(sent).toEqual([])
  expect(talk.stop).toHaveBeenCalledOnce()
  await does(() => {
    line.onEvent({ type: 'final', text: 'Send it.' })
    line.onEvent({ type: 'end' })
  })
  expect(sent).toEqual(['Send it.'])
})

it('does not send by itself when words may be missing, and says why', async () => {
  await press()
  await does(() => host.querySelector('form')!.requestSubmit())
  await ends(notice('request.noAnswer', {}))
  expect(sent).toEqual([])
  expect(button().className).toContain('chat__dictate--problem')
})

it('turns the microphone off when the service stops by itself', async () => {
  await press()
  await does(() => line.onEvent({ type: 'stopped' }))
  expect(microphone.stop).toHaveBeenCalledOnce()
  expect(button().getAttribute('aria-busy')).toBe('true')
})

it('says why the words stopped coming while the recording goes on, and no longer once it is over', async () => {
  await press()
  await does(() => line.onEvent({ type: 'recorded', notice: notice('dictation.liveQuota', {}) }))
  expect(button().getAttribute('aria-label')).toBe('Recording, 0:00: press to stop and transcribe')
  expect(tip).toContain('press to stop and transcribe. Live dictation is off for a minute')
  await press()
  await says('final', 'The rest.')
  await ends()
  expect(field().value).toBe('The rest.')
  expect(tip).toBe('<span>Dictate</span><kbd class="tip__keys">Ctrl+M</kbd>')
})

it('a second press before the microphone opens calls it off', async () => {
  let open!: (value: typeof microphone) => void
  dictationWays.microphone = () => new Promise((resolve) => (open = resolve))
  await press()
  await press()
  expect(button().getAttribute('aria-pressed')).toBe('false')
  await does(() => open(microphone))
  expect(microphone.stop).toHaveBeenCalledOnce()
})

it('lets go when another draft comes under it, and when the field goes away', async () => {
  await press()
  await show('other')
  expect(talk.close).toHaveBeenCalledOnce()
  await show()
  await press()
  await act(async () => root.render(null))
  expect(talk.close).toHaveBeenCalledTimes(2)
})
