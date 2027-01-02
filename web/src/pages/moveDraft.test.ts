// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftKey, type Draft } from './chatDraft.js'
import { FakeDraftDatabase } from './draftStorage.fixture.js'
import { draftCopyOf } from './draftText.js'
import type { moveDraft, useChatDraft } from './useChatDraft.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const from = { project: 'project', task: 'old' }
const to = { project: 'project', task: 'next' }
const keyOf = (owner: typeof from) => draftKey(owner.project, owner.task)
const note = new File(['sample'], 'note.txt')

let database: FakeDraftDatabase
let module: { moveDraft: typeof moveDraft; useChatDraft: typeof useChatDraft }
let root: Root
let field: ReturnType<typeof useChatDraft>

/** What the database holds of a chat's draft, its files by name. */
const kept = (owner: typeof from) => {
  const row = database.drafts.get(keyOf(owner)) as unknown as Draft | undefined
  return row && { text: row.text, files: row.files.map((file) => file.name), uploads: row.recovery?.uploads.length ?? 0, failure: row.failure }
}
const keep = (draft: Draft) => database.drafts.set(keyOf(from), { key: keyOf(from), task: from.task, savedAt: Date.now() - 1_000, ...draft })
const only = (text: string, files: string[] = []) => ({ text, files, uploads: 0, failure: undefined })

function Field({ owner }: { owner: typeof from }) {
  field = module.useChatDraft(owner, owner.task)
  return null
}
const settled = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)))
const show = async (owner: typeof from) => {
  await act(async () => root.render(createElement(Field, { key: owner.task, owner })))
  await settled()
}

/** A fresh load of the page: its modules anew over the same browser storage. */
async function load() {
  vi.resetModules()
  module = await import('./useChatDraft.js')
  root = createRoot(document.createElement('div'))
}

beforeEach(async () => {
  database = new FakeDraftDatabase()
  vi.stubGlobal('indexedDB', database.factory)
  localStorage.clear()
  await load()
})

afterEach(async () => {
  await act(async () => root.unmount())
})

it('moves the text and the files of a chat whose window is closed; the old chat keeps none', async () => {
  keep({ text: 'Unsent words', files: [note] })
  await module.moveDraft(from, to)
  expect(kept(to)).toEqual(only('Unsent words', ['note.txt']))
  expect(kept(from)).toBeUndefined()
  expect(draftCopyOf(keyOf(from))).toBeNull()
  await show(to)
  expect(field.text).toBe('Unsent words')
  expect(field.files.map((file) => file.name)).toEqual(['note.txt'])
})

it('moves the words typed a moment ago into the window that opens in place of the old one', async () => {
  await show(from)
  await act(async () => field.setText('Just typed'))
  await act(async () => {
    void module.moveDraft(from, to)
    root.render(createElement(Field, { key: to.task, owner: to }))
  })
  await settled()
  expect(field.text).toBe('Just typed')
  expect(kept(to)?.text).toBe('Just typed')
  expect(kept(from)).toBeUndefined()
})

it('moves the reply blocks ahead of those of the new chat', async () => {
  const block = (id: string) => ({ id, kind: 'text' as const, quote: `Point ${id}`, reply: 'yes' })
  await show(to)
  await act(async () => field.keepBlock(block('2')))
  keep({ text: '', files: [], blocks: [block('1')] })
  await act(async () => module.moveDraft(from, to))
  expect(field.blocks.map((each) => each.id)).toEqual(['1', '2'])
  expect(kept(from)).toBeUndefined()
})

it('takes no refusal of the last send along, and leaves the files sent to the old session with the old chat', async () => {
  const recovery = { uploads: [{ session: 'old', text: 'sent', files: [note], at: Date.now() }], restored: [] }
  keep({ text: 'Unsent words', files: [], recovery, failure: { code: 'chats.noAnswer', params: {} } as Draft['failure'] })
  await module.moveDraft(from, to)
  expect(kept(to)).toEqual(only('Unsent words'))
  expect(kept(from)).toEqual({ ...only(''), uploads: 1 })
})

it.each([['Unsent words'], ['']])('takes the refusal along when asked, with the text %j (BTN-2830)', async (text) => {
  const failure = { code: 'chats.noMachine', params: {} } as Draft['failure']
  keep({ text, files: [], failure })
  await module.moveDraft(from, to, true)
  expect(kept(to)).toEqual({ ...only(text), failure })
  expect(kept(from)).toBeUndefined()
})

it('writes nothing for a chat without a draft', async () => {
  await module.moveDraft(from, to)
  expect(database.drafts.size).toBe(0)
  expect(localStorage.length).toBe(0)
})

it('keeps the old draft with its files when the browser refuses to write the new one', async () => {
  keep({ text: 'Unsent words', files: [note] })
  // Forgetting the old one would go through.
  database.refused = keyOf(to)
  await module.moveDraft(from, to)
  expect(kept(to)).toBeUndefined()
  expect(kept(from)).toEqual(only('Unsent words', ['note.txt']))
})

it('shows the moved text in the new chat after a reload that cut its write off, and the old chat still has the files', async () => {
  keep({ text: 'Unsent words', files: [note] })
  database.cutOff = true
  void module.moveDraft(from, to)
  await settled()
  await act(async () => root.unmount())
  database.cutOff = false
  await load()
  await show(to)
  expect(field.text).toBe('Unsent words')
  expect(kept(from)).toEqual(only('Unsent words', ['note.txt']))
})
