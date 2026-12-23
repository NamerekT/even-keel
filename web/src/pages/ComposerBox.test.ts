// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import type { CommandTextHandle } from './CommandText.js'
import { ComposerBox } from './ComposerBox.js'

vi.mock('./DictateButton.js', () => ({ DictateButton: () => null }))

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let handle = createRef<CommandTextHandle>()
let setText: (text: string) => void = () => {}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  handle = createRef<CommandTextHandle>()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function box(start: string) {
  function Box() {
    const [text, put] = useState(start)
    setText = put
    return createElement(ComposerBox, { command: handle, text, files: [], sending: false, rows: 2, onText: put, onFiles() {}, onAttach() {}, sendOff: false })
  }
  await act(async () => root.render(createElement(Box)))
}

const slot = () => host.querySelector('.chat__slash-slot')!
const button = () => host.querySelector<HTMLButtonElement>('.chat__slash')!
const gone = () => slot().classList.contains('chat__slash-slot--gone')

it('shows the `/` button for an empty field, hides it for any text and brings it back once the field is empty', async () => {
  await box('')
  expect(gone()).toBe(false)
  await act(async () => setText('Thanks'))
  expect(gone()).toBe(true)
  await act(async () => setText(''))
  expect(gone()).toBe(false)
})

it('keeps the hidden button out of the Tab order and without a tip', async () => {
  await box('draft')
  expect(gone()).toBe(true)
  expect(button().tabIndex).toBe(-1)
  expect(slot().querySelector('.tipped')!.getAttribute('data-off')).toBe('true')
})

it('moves the slash into the field on a press: the button leaves, the field is focused and the commands menu is open', async () => {
  await box('')
  await act(async () => button().click())
  const area = host.querySelector('textarea')!
  expect(area.value).toBe('/')
  expect(gone()).toBe(true)
  expect(document.activeElement).toBe(area)
  expect(host.querySelector('.chat__commands')).not.toBeNull()
  expect(host.querySelector('.tip')).toBeNull()
})

it('opens the send button\'s tip on a press only when the press sends nothing', async () => {
  const send = async (sendOff: boolean) => {
    const props = { command: handle, text: 'draft', files: [], sending: false, rows: 2, onText() {}, onFiles() {}, onAttach() {}, sendOff }
    await act(async () => root.render(createElement(ComposerBox, { ...props, ...(sendOff ? { reason: 'Locked' } : { sendTip: 'Goes mid-turn' }) })))
    await act(async () => host.querySelector<HTMLButtonElement>('.chat__send')!.click())
    return host.querySelector('.tip')?.textContent
  }
  expect(await send(false)).toBeUndefined()
  expect(await send(true)).toBe('Locked')
})

it('slides only for a change after the first paint, not for a draft that was already there', async () => {
  await box('draft')
  expect(slot().classList.contains('chat__slash-slot--still')).toBe(true)
  await act(async () => setText(''))
  expect(slot().classList.contains('chat__slash-slot--still')).toBe(false)
})

it.each([
  ['a phone', true, t.session.chat.workingShort],
  ['a computer', false, t.session.chat.working],
])('says on %s why the field of a working session is shut, with the whole reason in the send button\'s tip', async (_where, phone, hint) => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query.includes('max-width'), addEventListener() {}, removeEventListener() {} }))
  await act(async () => root.render(createElement(ComposerBox, {
    command: handle, text: '', files: [], sending: false, rows: 2, onText() {}, onFiles() {}, onAttach() {}, sendOff: true, reason: t.session.chat.working,
  })))
  expect(host.querySelector('.chat__placeholder')?.textContent).toBe(hint)
  await act(async () => host.querySelector<HTMLButtonElement>('.chat__send')!.click())
  expect(host.querySelector('.tip')?.textContent).toBe(t.session.chat.working)
})

it('keeps any other reason whole on a phone', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} }))
  await act(async () => root.render(createElement(ComposerBox, {
    command: handle, text: '', files: [], sending: false, rows: 2, onText() {}, onFiles() {}, onAttach() {}, sendOff: true, reason: t.session.chat.sending,
  })))
  expect(host.querySelector('.chat__placeholder')?.textContent).toBe(t.session.chat.sending)
})
