// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCaretInSight } from './useCaretInSight.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const TEXT_HEIGHT = 286

let resized: () => void
let height: number
let root: Root

class FakeObserver {
  constructor(callback: () => void) {
    resized = callback
  }
  observe() {}
  disconnect() {}
}

function Field() {
  const ref = useRef<HTMLTextAreaElement>(null)
  useCaretInSight(ref)
  return createElement('textarea', { ref })
}

beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', FakeObserver)
  height = 194
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Field)))
  field().value = 'a long draft'
  Object.defineProperty(field(), 'clientHeight', { configurable: true, get: () => height })
  Object.defineProperty(field(), 'scrollHeight', { configurable: true, get: () => TEXT_HEIGHT })
  resized()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

const field = () => document.querySelector('textarea')!
const resize = (to: number) => {
  height = to
  resized()
}

it('keeps the end of the draft in sight as the keyboard takes the height of the field (EKR-211)', () => {
  field().focus()
  field().scrollTop = TEXT_HEIGHT - 194
  resize(150)
  expect(field().scrollTop).toBe(TEXT_HEIGHT - 150)
  resize(111)
  expect(field().scrollTop).toBe(TEXT_HEIGHT - 111)
})

it('leaves a field scrolled up where the reader put it', () => {
  field().focus()
  field().scrollTop = 20
  resize(111)
  expect(field().scrollTop).toBe(20)
})

it('leaves a field without the focus, whose fold shows the start of the draft', () => {
  field().scrollTop = TEXT_HEIGHT - 194
  resize(111)
  expect(field().scrollTop).toBe(TEXT_HEIGHT - 194)
})

it('leaves a draft seen whole at its start while the caret is there', () => {
  height = TEXT_HEIGHT
  resized()
  field().focus()
  field().setSelectionRange(0, 0)
  resize(111)
  expect(field().scrollTop).toBe(0)
})
