// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { CardDescription } from './CardDescription.js'
import './DescriptionEditor.js'
import type { CardEditor } from './useCardEdit.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let answer: (refused: Notice | null) => Promise<void>
const run = vi.fn<CardEditor['run']>()

const snapshot = { state: null }
const source = { snapshot: () => snapshot, subscribe: () => () => {} } as unknown as LiveSource

function Card() {
  const [saving, setSaving] = useState(false)
  const editor = {
    project: 'project-guid',
    saving: () => saving,
    run: (...args: Parameters<CardEditor['run']>) => {
      void run(...args)
      setSaving(true)
      return new Promise<Notice | null>((resolve) => {
        answer = (refused) =>
          act(async () => {
            setSaving(false)
            resolve(refused)
          })
      })
    },
  } as unknown as CardEditor
  return createElement(CardDescription, { task: 'DEMO-1', text: 'Old text', editor, render: (text) => createElement('p', { className: 'shown' }, text) })
}

beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  localStorage.setItem('even-keel.description.look', 'markdown')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(Card) })))
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  vi.clearAllMocks()
})

const field = () => host.querySelector('textarea')
const button = (text: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === text)!
const press = (text: string) => act(async () => button(text).click())
const open = async () => {
  await press(t.card.edit.describe.edit)
  await act(async () => vi.waitFor(() => expect(field()).not.toBeNull()))
}
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text)
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
  })

it('closes the editor on what was saved and gives the focus back to its button', async () => {
  await open()
  await type('New text')
  await press(t.card.edit.describe.save)
  await answer(null)
  expect(field()).toBeNull()
  expect(host.querySelector('.shown')!.textContent).toBe('New text')
  expect(document.activeElement).toBe(button(t.card.edit.describe.edit))
})

it('keeps what was typed while the text was being saved (BTN-2233)', async () => {
  await open()
  await type('New text')
  await press(t.card.edit.describe.save)
  await type('New text and more')
  await answer(null)
  expect(field()!.value).toBe('New text and more')

  await press(t.card.edit.describe.save)
  expect(run).toHaveBeenLastCalledWith('query', 'builtin/edit', { task: 'DEMO-1', field: 'description', from: 'New text', to: 'New text and more' }, expect.anything())
  await answer(null)
  expect(field()).toBeNull()
})

it('does not take the focus from where the person went while it was saving', async () => {
  const other = document.body.appendChild(document.createElement('input'))
  await open()
  await type('New text')
  await press(t.card.edit.describe.save)
  other.focus()
  await answer(null)
  expect(document.activeElement).toBe(other)
})
