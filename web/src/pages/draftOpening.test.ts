// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftKey, type Draft } from './chatDraft.js'
import { ShutComposer } from './ComposerBox.js'
import { draftTextOf, keepDraftText } from './draftText.js'

vi.mock('./DictateButton.js', () => ({ DictateButton: () => null }))

let answer: (draft: Draft | null) => void = () => {}
vi.mock('./chatDraft.js', async (original) => ({
  ...(await original<typeof import('./chatDraft.js')>()),
  readDraft: () => new Promise<Draft | null>((resolve) => (answer = resolve)),
  writeDraft: async () => {},
}))

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  localStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const open = (task: string) =>
  act(async () => root.render(createElement(ShutComposer, { owner: { project: 'p1', task }, sessionId: 's1', reason: 'Closed' })))
const slot = () => host.querySelector('.chat__slash-slot')!.className.split(' ').slice(1)
const text = () => host.querySelector('textarea')!.value

it('opens a chat with a saved draft on its text, the `/` button gone from the first frame on', async () => {
  keepDraftText(draftKey('p1', 'A-1'), 'one\ntwo')
  await open('A-1')
  expect(text()).toBe('one\ntwo')
  expect(slot()).toEqual(['chat__slash-slot--gone', 'chat__slash-slot--still'])
  await act(async () => answer({ text: 'one\ntwo', files: [] }))
  expect(text()).toBe('one\ntwo')
  expect(slot()).toContain('chat__slash-slot--gone')
})

it('holds back the rise of the phone row for the draft the chat opened with, not for an edit of it', async () => {
  const held = () => host.querySelector('.chat__row')!.classList.contains('chat__row--as-opened')
  keepDraftText(draftKey('p1', 'A-4'), 'one\ntwo')
  await open('A-4')
  expect(held()).toBe(true)
  await act(async () => answer({ text: 'one\ntwo\nthree', files: [] }))
  expect(held()).toBe(false)
})

it('opens an empty chat with the button in place, and the read of no draft moves nothing', async () => {
  await open('A-2')
  expect(slot()).toEqual(['chat__slash-slot--still'])
  await act(async () => answer(null))
  expect(slot()).not.toContain('chat__slash-slot--gone')
})

it('goes by the saved draft where the copy of its text is stale', async () => {
  keepDraftText(draftKey('p1', 'A-3'), 'already sent')
  await open('A-3')
  await act(async () => answer(null))
  expect(text()).toBe('')
  expect(draftTextOf(draftKey('p1', 'A-3'))).toBe('')
})
