// @vitest-environment happy-dom
import type { Editor as TipTap } from '@tiptap/core'
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { DescriptionEditor } from './DescriptionEditor.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let coarse = false

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query.includes('coarse'), addEventListener() {}, removeEventListener() {} }))
  // The Markdown field, unless a test opens the visual editor.
  localStorage.setItem('even-keel.description.look', 'markdown')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  coarse = false
  vi.restoreAllMocks()
})

interface EditorProps {
  initial?: string
  onText: (text: string) => void
  onUpload: (file: File) => Promise<{ name: string; type: string; url: string }>
}

function Editor({ initial = '', onText, onUpload }: EditorProps) {
  const [text, setText] = useState(initial)
  const write = (next: string) => {
    setText(next)
    onText(next)
  }
  return createElement(DescriptionEditor, { start: initial, text, revision: 0, busy: false, failure: null, limit: 1000, onText: write, onUpload, onSave() {}, onClose() {} })
}

const hint = () => host.querySelector('.description__head .help [hidden]')!.textContent

it('attaches a file picked with the "+" as a dropped one: an upload mark, then the picture', async () => {
  const texts: string[] = []
  const onUpload = vi.fn(async (file: File) => ({ name: file.name, type: file.type, url: '/files/shot.png' }))
  await act(async () => root.render(createElement(Editor, { onText: (text) => texts.push(text), onUpload })))
  const input = host.querySelector<HTMLInputElement>('.description__foot input[type=file]')!
  const shot = new File(['x'], 'shot.png', { type: 'image/png' })
  Object.defineProperty(input, 'files', { configurable: true, value: [shot] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(onUpload).toHaveBeenCalledWith(shot)
  expect(texts.at(-1)).toContain('![shot.png](/files/shot.png)')
})

it('names the keys, Ctrl+V and dropping with a mouse, and only the buttons on a touch screen', async () => {
  await act(async () => root.render(createElement(Editor, { onText() {}, onUpload: vi.fn() })))
  expect(hint()).toBe(t.card.edit.describe.saveTipFiles)
  await act(async () => root.unmount())
  coarse = true
  root = createRoot(host)
  await act(async () => root.render(createElement(Editor, { onText() {}, onUpload: vi.fn() })))
  expect(hint()).toBe(t.card.edit.describe.saveTipTouch)
  expect(hint()).not.toMatch(/Ctrl|\bEsc\b|drop/i)
  await act(async () => host.querySelector<HTMLButtonElement>('.description__foot button.chat__attach')!.click())
  expect(host.querySelector('dialog.attach-sheet h2')!.textContent).toBe(t.card.edit.describe.attachTitle)
})

const DESCRIBED = 'First line.\n\nSecond line.'

/** Chrome on Android focuses a field the page filled with the caret at its start; happy-dom leaves it at the end. */
function caretAtStartOnFocus() {
  const focus = HTMLElement.prototype.focus
  vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(function (this: HTMLTextAreaElement, options?: FocusOptions) {
    focus.call(this, options)
    this.setSelectionRange(0, 0)
  })
}

it('opens the Markdown field with the caret at the end: a description is added to more often than edited at its top', async () => {
  caretAtStartOnFocus()
  await act(async () => root.render(createElement(Editor, { initial: DESCRIBED, onText() {}, onUpload: vi.fn() })))
  const field = host.querySelector<HTMLTextAreaElement>('textarea.description__source')!
  expect(document.activeElement).toBe(field)
  expect([field.selectionStart, field.selectionEnd]).toEqual([DESCRIBED.length, DESCRIBED.length])
})

it('puts a picture picked with the "+" after the text when the field was not tapped', async () => {
  caretAtStartOnFocus()
  const texts: string[] = []
  const onUpload = vi.fn(async (file: File) => ({ name: file.name, type: file.type, url: '/files/shot.png' }))
  await act(async () => root.render(createElement(Editor, { initial: DESCRIBED, onText: (text) => texts.push(text), onUpload })))
  const input = host.querySelector<HTMLInputElement>('.description__foot input[type=file]')!
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'shot.png', { type: 'image/png' })] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(texts.at(-1)!.startsWith(DESCRIBED)).toBe(true)
  expect(texts.at(-1)!.trimEnd().endsWith('![shot.png](/files/shot.png)')).toBe(true)
})

const visual = () => host.querySelector<HTMLElement & { editor: TipTap }>('.ProseMirror')!.editor

it('opens the visual editor with the caret at the end of the text', async () => {
  localStorage.setItem('even-keel.description.look', 'preview')
  await act(async () => root.render(createElement(Editor, { initial: DESCRIBED, onText() {}, onUpload: vi.fn() })))
  await act(async () => new Promise((done) => setTimeout(done, 20)))
  const state = visual().state
  const end = state.doc.content.size - 1
  expect([state.selection.from, state.selection.to]).toEqual([end, end])
})

describe('a file put into the visual editor (BTN-2254)', () => {
  const texts: string[] = []
  let answers: { done: (file: { name: string; type: string; url: string }) => void; refuse: (reason: unknown) => void }[] = []

  /** The visual editor on `initial`, its caret right after `at` (the end without one). */
  async function open(initial: string, at?: string) {
    texts.length = 0
    answers = []
    localStorage.setItem('even-keel.description.look', 'preview')
    const onUpload = () => new Promise<{ name: string; type: string; url: string }>((done, refuse) => answers.push({ done, refuse }))
    await act(async () => root.render(createElement(Editor, { initial, onText: (text) => texts.push(text), onUpload })))
    await act(async () => new Promise((done) => setTimeout(done, 20)))
    if (at !== undefined) await act(async () => void visual().commands.setTextSelection(after(at)))
  }
  function after(piece: string): number {
    let found = -1
    visual().state.doc.descendants((node, pos) => {
      const at = node.isText ? node.text!.indexOf(piece) : -1
      if (at >= 0) found = pos + at + piece.length
    })
    expect(found).toBeGreaterThan(0)
    return found
  }
  async function attach(...names: string[]) {
    const input = host.querySelector<HTMLInputElement>('.description__foot input[type=file]')!
    const files = names.map((name) => new File(['x'], name, { type: name.endsWith('.png') ? 'image/png' : 'application/pdf' }))
    Object.defineProperty(input, 'files', { configurable: true, value: files })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  }
  const upload = (n: number, name: string, type = 'image/png') => act(async () => answers[n - 1]!.done({ name, type, url: `/files/${n}` }))
  const pick = (look: string) => act(async () => [...host.querySelectorAll<HTMLElement>('.description__head button, .description__head [role=radio]')].find((option) => option.textContent === look)!.click())
  const mark = (name: string, n: number) => `![${t.card.edit.describe.uploading(name)}](#upload-${n})`

  it('stands there while it uploads, then is the picture, and Preview stays', async () => {
    await open(DESCRIBED)
    await attach('shot.png')
    expect(texts.at(-1)).toBe(`${DESCRIBED}\n\n${mark('shot.png', 1)}`)
    await upload(1, 'shot.png')
    expect(texts.at(-1)).toBe(`${DESCRIBED}\n\n![shot.png](/files/1)`)
    expect(host.querySelector('textarea')).toBeNull()
    expect(localStorage.getItem('even-keel.description.look')).toBe('preview')
  })

  it('goes in at the caret: inside a line, after a line at its end, after a heading and a code block', async () => {
    await open(DESCRIBED, 'First')
    await attach('a.png')
    await upload(1, 'a.png')
    expect(texts.at(-1)).toBe('First![a.png](/files/1) line.\n\nSecond line.')
    for (const [initial, at] of [[DESCRIBED, 'First line.'], ['## Head\n\nText', 'He'], ['```\ncode\n```\n\nText', 'co']] as const) {
      await act(async () => root.unmount())
      root = createRoot(host)
      await open(initial, at)
      await attach('a.png')
      await upload(1, 'a.png')
      const [head, ...rest] = initial.split('\n\n')
      expect(texts.at(-1)).toBe([head, '![a.png](/files/1)', ...rest].join('\n\n'))
    }
  })

  it('is the first line of an empty description', async () => {
    await open('')
    await attach('a.png', 'b.png')
    expect(texts.at(-1)).toBe(`${mark('a.png', 1)}\n\n${mark('b.png', 2)}`)
  })

  it('stays in the cell of a table', async () => {
    await open('| a | b |\n| --- | --- |\n| one | two |', 'one')
    await attach('a.png')
    await upload(1, 'a.png')
    expect(texts.at(-1)).toContain('| one![a.png](/files/1) | two |')
  })

  it('leaves the selected text in place', async () => {
    await open(DESCRIBED)
    await act(async () => void visual().commands.setTextSelection({ from: 1, to: after('First line.') }))
    await attach('a.png')
    expect(texts.at(-1)).toBe(`First line.\n\n${mark('a.png', 1)}\n\nSecond line.`)
  })

  it('keeps the order of several files, whichever answers first; a file that is no picture is a link', async () => {
    await open(DESCRIBED)
    await attach('a.png', 'b.pdf')
    await upload(2, 'b.pdf', 'application/pdf')
    await upload(1, 'a.png')
    expect(texts.at(-1)).toBe(`${DESCRIBED}\n\n![a.png](/files/1)\n\n[b.pdf](/files/2)`)
    await act(async () => void visual().commands.insertContent(' next'))
    expect(texts.at(-1)).toMatch(/\[b\.pdf\]\(\/files\/2\) next$/)
  })

  it('goes away when refused, its line too', async () => {
    await open(DESCRIBED, 'First line.')
    await attach('a.png')
    await act(async () => answers[0]!.refuse(new Error('no')))
    expect(texts.at(-1)).toBe(DESCRIBED)
    expect(visual().state.doc.childCount).toBe(2)
    expect(visual().state.selection.from).toBe(after('First line.'))
  })

  it('is finished in the view that is open when the answer comes', async () => {
    await open(DESCRIBED)
    await attach('a.png', 'b.png')
    await pick(t.card.edit.describe.markdown)
    await upload(1, 'a.png')
    expect(host.querySelector('textarea')!.value).toBe(`${DESCRIBED}\n\n![a.png](/files/1)\n\n${mark('b.png', 2)}`)
    await pick(t.card.edit.describe.preview)
    await upload(2, 'b.png')
    expect(texts.at(-1)).toBe(`${DESCRIBED}\n\n![a.png](/files/1)\n\n![b.png](/files/2)`)
  })

  it('is undone in one step and never comes back as an unfinished upload', async () => {
    await open(DESCRIBED)
    await attach('a.png')
    await act(async () => void visual().commands.undo())
    expect(texts.at(-1)).toBe(DESCRIBED)
    await upload(1, 'a.png')
    expect(texts.at(-1)).toBe(DESCRIBED)
    await act(async () => void visual().commands.redo())
    expect(texts.at(-1)).toBe(`${DESCRIBED}\n\n![a.png](/files/1)`)
    await act(async () => void visual().commands.undo())
    expect(texts.at(-1)).toBe(DESCRIBED)
  })
})
