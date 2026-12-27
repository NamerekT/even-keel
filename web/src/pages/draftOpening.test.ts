// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftKey, type SavedDraft } from './chatDraft.js'
import { ShutComposer } from './ComposerBox.js'
import { keepDraftCopy } from './draftText.js'
import { MiniChat } from './miniChat.js'

vi.mock('./DictateButton.js', () => ({ DictateButton: () => null }))

let answer: (draft: SavedDraft | null) => void = () => {}
vi.mock('./chatDraft.js', async (original) => ({
  ...(await original<typeof import('./chatDraft.js')>()),
  readDraft: () => new Promise<SavedDraft | null>((resolve) => (answer = resolve)),
  writeDraft: async () => true,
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
const copy = (task: string, draft: string, at: number) => keepDraftCopy({ key: draftKey('p1', task), task, text: draft, files: [], at })

it('opens a chat with a saved draft on its text, the `/` button gone from the first frame on', async () => {
  copy('A-1', 'one\ntwo', 1)
  await open('A-1')
  expect(text()).toBe('one\ntwo')
  expect(slot()).toEqual(['chat__slash-slot--gone', 'chat__slash-slot--still'])
  await act(async () => answer({ text: 'one\ntwo', files: [], savedAt: 1 }))
  expect(text()).toBe('one\ntwo')
  expect(slot()).toContain('chat__slash-slot--gone')
})

it('holds back the rise of the phone row for the draft the chat opened with, not for an edit of it', async () => {
  const held = () => host.querySelector('.chat__row')!.classList.contains('chat__row--as-opened')
  copy('A-4', 'one\ntwo', 1)
  await open('A-4')
  expect(held()).toBe(true)
  await act(async () => answer({ text: 'one\ntwo\nthree', files: [], savedAt: 2 }))
  expect(held()).toBe(false)
})

it('takes the two tiers in the small chat and gives them back in the column', async () => {
  const row = () => host.querySelector('.chat__row')!.classList
  const show = (mini: boolean) =>
    act(async () =>
      root.render(
        createElement(MiniChat.Provider, { value: mini }, createElement(ShutComposer, { owner: { project: 'p1', task: 'A-6' }, sessionId: 's1', reason: 'Closed' })),
      ),
    )
  copy('A-6', 'one\ntwo', 1)
  await show(false)
  expect(row().contains('chat__row--tiers')).toBe(false)
  await show(true)
  expect(row().contains('chat__row--tiers')).toBe(true)
  await show(false)
  expect(row().contains('chat__row--tiers')).toBe(false)
})

it('opens an empty chat with the button in place, and the read of no draft moves nothing', async () => {
  await open('A-2')
  expect(slot()).toEqual(['chat__slash-slot--still'])
  await act(async () => answer(null))
  expect(slot()).not.toContain('chat__slash-slot--gone')
})

it('goes by the saved draft where the copy is older', async () => {
  copy('A-3', 'before', 1)
  await open('A-3')
  await act(async () => answer({ text: 'after', files: [], savedAt: 2 }))
  expect(text()).toBe('after')
})

it('stays empty where the copy says that the saved draft was sent', async () => {
  copy('A-5', '', 2)
  await open('A-5')
  await act(async () => answer({ text: 'already sent', files: [], savedAt: 1 }))
  expect(text()).toBe('')
})
