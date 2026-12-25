// @vitest-environment happy-dom
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { TaskCard as Card } from '../../../src/tracker/card.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { AskedJournal } from './CardAnswer.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const DRAFT = 'even-keel.draft.project-guid.ABC-1.answer'

const card = (fields: Partial<Card> = {}) =>
  ({ id: 'ABC-1', comments: [], labels: [{ name: 'Question', role: 'question' }], ready: true, answerable: true, ...fields }) as unknown as Card

const command = vi.fn<(name: string, body?: Record<string, unknown>) => Promise<void>>()
const onChanged = vi.fn()
const snapshot = { state: { cliCopies: {} } as unknown as EvenKeelState }
const source = { snapshot: () => snapshot, subscribe: () => () => {}, command } as unknown as LiveSource

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  command.mockReset().mockResolvedValue(undefined)
  onChanged.mockReset()
  localStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(shown: Card, inChat = false) {
  const props = { card: shown, project: 'project-guid', inChat, refused: null, field: createRef<HTMLTextAreaElement>(), onChanged, editor: null, render: (text: string) => text, plain: (text: string) => text }
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(AskedJournal, props) })))
}

const field = () => host.querySelector('textarea')
const button = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!
const press = () => act(async () => button().click())

async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text)
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe("the answer to a question left in the task, from its card (BTN-2431)", () => {
  it('stands on a card without comments and sends the text, then the card is read anew', async () => {
    await render(card())
    expect(button().disabled).toBe(true)
    await type('  The first one  ')
    await press()
    expect(command).toHaveBeenCalledExactlyOnceWith('task/answer', { task: 'ABC-1', text: 'The first one' })
    expect(onChanged).toHaveBeenCalledOnce()
    expect(localStorage.getItem(DRAFT)).toBeNull()
    expect(button().disabled).toBe(true)

    await render(card({ labels: [], ready: false, answerable: false }))
    expect(field()).toBeNull()
  })

  it('keeps an unsent answer for the next open of the card', async () => {
    await render(card())
    await type('Half an answer')
    await act(async () => root.unmount())
    root = createRoot(host)
    await render(card())
    expect(field()!.value).toBe('Half an answer')
  })

  it('keeps the field, the text and the refusal when only the comment landed, and sends the same words again', async () => {
    command.mockRejectedValueOnce(fail('task.answerKept', { task: 'ABC-1' }))
    await render(card())
    await type('The first one')
    await press()
    expect(onChanged).toHaveBeenCalledOnce()

    // The label is off, the task is still in the backlog.
    await render(card({ labels: [], answerable: false }))
    expect(field()!.value).toBe('The first one')
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('ABC-1')
    expect(localStorage.getItem(DRAFT)).not.toBeNull()

    await press()
    expect(command.mock.calls.map(([, body]) => body!.text)).toEqual(['The first one', 'The first one'])
    await render(card({ labels: [], ready: false, answerable: false }))
    expect(field()).toBeNull()
    expect(localStorage.getItem(DRAFT)).toBeNull()
  })

  it('leaves once the task is in the chain by another way after a kept answer', async () => {
    command.mockRejectedValueOnce(fail('task.answerKept', { task: 'ABC-1' }))
    await render(card())
    await type('The first one')
    await press()
    await render(card({ labels: [], ready: false, answerable: false }))
    expect(field()).toBeNull()
  })

  it('says that the question was answered elsewhere and leaves the text to copy', async () => {
    command.mockRejectedValueOnce(fail('task.notAsking', { task: 'ABC-1' }))
    await render(card())
    await type('Too late')
    await press()
    await render(card({ labels: [], ready: false, answerable: false }))
    expect(field()!.value).toBe('Too late')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('drops the draft of a question that is gone', async () => {
    localStorage.setItem(DRAFT, JSON.stringify({ from: '', to: 'To an older question' }))
    await render(card({ labels: [], answerable: false }))
    expect(field()).toBeNull()
    expect(localStorage.getItem(DRAFT)).toBeNull()
  })

  it('offers no field while the session asks in its chat', async () => {
    await render(card(), true)
    expect(field()).toBeNull()
  })

  it('sends on Ctrl+Enter, a plain Enter is a new line', async () => {
    await render(card())
    await type('The first one')
    const key = (ctrlKey: boolean) => act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey, bubbles: true, cancelable: true })))
    await key(false)
    expect(command).not.toHaveBeenCalled()
    await key(true)
    expect(command).toHaveBeenCalledOnce()
  })
})
