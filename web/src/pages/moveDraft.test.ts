// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftKey, isBlank, type Draft } from './chatDraft.js'
import { moveDraft, useChatDraft } from './useChatDraft.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const saved = new Map<string, Draft>()
let full = false
vi.mock('./chatDraft.js', async (original) => ({
  ...await original<typeof import('./chatDraft.js')>(),
  readDraft: async (key: string) => saved.get(key) ?? null,
  writeDraft: async (key: string, _task: string, value: Draft) => {
    if (full && !isBlank(value)) return false
    if (isBlank(value) && !value.recovery) saved.delete(key)
    else saved.set(key, value)
    return true
  },
}))

const from = { project: 'project', task: 'old' }
const to = { project: 'project', task: 'next' }
const kept = (owner: typeof from) => saved.get(draftKey(owner.project, owner.task))
const keep = (draft: Draft) => saved.set(draftKey(from.project, from.task), draft)
const note = new File(['sample'], 'note.txt')

let root: Root
let field: ReturnType<typeof useChatDraft>
function Field({ owner }: { owner: typeof from }) {
  field = useChatDraft(owner, owner.task)
  return null
}
const show = (owner: typeof from) => act(async () => root.render(createElement(Field, { key: owner.task, owner })))

beforeEach(() => {
  root = createRoot(document.createElement('div'))
})

afterEach(async () => {
  await act(async () => root.unmount())
  saved.clear()
  full = false
})

it('moves the text and the files of a chat whose window is closed; the old chat keeps none', async () => {
  keep({ text: 'Unsent words', files: [note] })
  await moveDraft(from, to)
  expect(kept(to)).toEqual({ text: 'Unsent words', files: [note] })
  expect(kept(from)).toBeUndefined()
  await show(to)
  expect(field).toMatchObject({ text: 'Unsent words', files: [note] })
})

it('moves the words typed a moment ago into the window that opens in place of the old one', async () => {
  await show(from)
  await act(async () => field.setText('Just typed'))
  await act(async () => {
    void moveDraft(from, to)
    root.render(createElement(Field, { key: to.task, owner: to }))
  })
  expect(field.text).toBe('Just typed')
  expect(kept(to)?.text).toBe('Just typed')
  expect(kept(from)).toBeUndefined()
})

it('takes no refusal of the last send along, and leaves the files sent to the old session with the old chat', async () => {
  const recovery = { uploads: [{ session: 'old', text: 'sent', files: [note], at: Date.now() }], restored: [] }
  keep({ text: 'Unsent words', files: [], recovery, failure: { code: 'chats.noAnswer', params: {} } as Draft['failure'] })
  await moveDraft(from, to)
  expect(kept(to)).toEqual({ text: 'Unsent words', files: [] })
  expect(kept(from)).toEqual({ text: '', files: [], recovery })
})

it('writes nothing for a chat without a draft', async () => {
  await moveDraft(from, to)
  expect(saved.size).toBe(0)
})

it('keeps the old draft when the browser refuses to write the new one', async () => {
  keep({ text: 'Unsent words', files: [note] })
  full = true
  await moveDraft(from, to)
  expect(kept(from)).toEqual({ text: 'Unsent words', files: [note] })
})
