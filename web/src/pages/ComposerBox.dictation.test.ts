// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { notice, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'

vi.hoisted(() => {
  Object.assign(window, { isSecureContext: true, AudioContext: class {}, AudioWorkletNode: class {} })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => {} }, configurable: true })
})
// A worker of its own, as every file that mocks a module: what is set on `window` above stays here.
vi.mock('./ReplyEditor.js', () => ({ ReplyEditor: () => null }))
vi.mock('../ui/Tipped.js', () => ({ Tipped: ({ children }: { children: unknown }) => children }))

import { dictationWays, type LiveTalkOptions } from '../live/dictation.js'
import type { CommandTextHandle } from './CommandText.js'
import { ComposerBox } from './ComposerBox.js'

const real = { ...dictationWays }
const snapshot = { state: { dictationLive: true, projectKeys: {}, config: { projects: {} } }, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource

let host: HTMLElement
let root: Root
let line: LiveTalkOptions
let coarse: boolean
let path: string

const otherDraft = () => {}
function Box({ other }: { other: boolean }) {
  const [text, setText] = useState('')
  return createElement(ComposerBox, { command: createRef<CommandTextHandle>(), text, files: [], sending: false, rows: 2, onText: other ? otherDraft : setText, onFiles() {}, onAttach() {}, sendOff: false })
}
function Path() {
  path = useLocation().pathname
  return null
}

const does = (step: () => unknown) => act(async () => void (await step()))
const show = (other = false) =>
  does(() => root.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: [createElement(Box, { key: 'box', other }), createElement(Path, { key: 'path' })] }))))
const microphone = () => host.querySelector<HTMLButtonElement>('.chat__dictate')!
const press = () => does(() => microphone().click())
const ends = (why?: Notice) => does(() => line.onEvent({ type: 'end', ...(why && { notice: why }) }))
/** The band on view: a folded one keeps its words while it leaves. */
const band = () => host.querySelector('.chat__banner.ui-fold__body--open .chat-banner')
const amber = () => microphone().classList.contains('chat__dictate--problem')

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(Date.now() + 3_600_000)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  coarse = true
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} }))
  dictationWays.microphone = async () => ({ stop: async () => {} })
  dictationWays.open = (options) => ((line = options), { hear() {}, stop() {}, close() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(dictationWays, real)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('on a touch screen says over the field why dictation was refused, and no longer once it listens again', async () => {
  await show()
  await press()
  expect(band()).toBeNull()
  await ends(notice('request.noAnswer', {}))
  expect(band()?.textContent).toBe(say(notice('request.noAnswer', {})))
  expect(amber()).toBe(true)
  await press()
  expect(band()).toBeNull()
})

it('says that the browser gave no microphone', async () => {
  dictationWays.microphone = async () => Promise.reject(new DOMException('', 'NotAllowedError'))
  await show()
  await press()
  expect(band()?.textContent).toBe(t.session.chat.dictate.blocked)
})

it('leads to the setting of a key Google refused', async () => {
  await show()
  await press()
  await ends(notice('dictation.liveKey', {}))
  await does(() => band()!.querySelector<HTMLButtonElement>('.button')!.click())
  expect(path).toBe('/settings')
})

it('✕ closes the reason and gives the microphone its own look back; the same refusal shows again', async () => {
  await show()
  for (let time = 0; time < 2; time++) {
    await press()
    await ends(notice('request.noAnswer', {}))
    await does(() => band()!.querySelector<HTMLButtonElement>('.chat-banner__close')!.click())
    expect(band()).toBeNull()
    expect(amber()).toBe(false)
  }
})

it('says why the words stopped coming while the recording goes on, and ✕ does not stop it', async () => {
  await show()
  await press()
  await does(() => line.onEvent({ type: 'recorded', notice: notice('dictation.liveQuota', {}) }))
  expect(band()?.textContent).toBe(say(notice('dictation.liveQuota', {})))
  await does(() => band()!.querySelector<HTMLButtonElement>('.chat-banner__close')!.click())
  expect(band()).toBeNull()
  expect(microphone().getAttribute('aria-pressed')).toBe('true')
})

it('leaves with the draft it was said over', async () => {
  await show()
  await press()
  await ends(notice('request.noAnswer', {}))
  await show(true)
  expect(band()).toBeNull()
  expect(amber()).toBe(false)
})

it('leaves the reason to the tip under a mouse', async () => {
  coarse = false
  await show()
  await press()
  await ends(notice('request.noAnswer', {}))
  expect(amber()).toBe(true)
  expect(band()).toBeNull()
})
