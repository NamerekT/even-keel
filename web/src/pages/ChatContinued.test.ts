// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatCard } from '../../../src/chats/model.js'
import { t } from '../i18n/index.js'
import { ChatContinued, PEEK_HIDE_MS, PEEK_SHOW_MS } from './ChatContinued.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const query = vi.fn()
vi.mock('../live/context.js', () => ({ useLive: () => ({ query }) }))

const earlier: ChatCard = {
  id: 'chat-000000000000', project: 'project', title: 'Earlier chat', agent: 'claude', account: 'global', model: 'haiku', effort: null,
  state: 'answered', context: null, last: null, lastAt: new Date().toISOString(), raisedAt: new Date().toISOString(), unread: false, sessionId: null,
  archivedAt: null, successor: null, previous: null,
}

let root: Root
let feed: HTMLDivElement
const onOpen = vi.fn()

beforeEach(async () => {
  vi.useFakeTimers()
  query.mockResolvedValue(earlier)
  feed = document.body.appendChild(document.createElement('div'))
  root = createRoot(feed)
  await act(async () => root.render(createElement(ChatContinued, { previous: earlier.id, onOpen })))
})

afterEach(() => {
  act(() => root.unmount())
  feed.remove()
  onOpen.mockReset()
  vi.useRealTimers()
})

const pill = () => feed.querySelector<HTMLElement>('.chat-continued')!
const button = () => pill().querySelector<HTMLButtonElement>('button')!
const classes = () => [...pill().classList].filter((name) => name !== 'chat-continued')

async function scrollTo(top: number) {
  feed.scrollTop = top
  await act(async () => feed.dispatchEvent(new Event('scroll')))
}

async function point(type: 'pointerover' | 'pointerout', pointerType = 'mouse') {
  await act(async () => button().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, relatedTarget: document.body })))
}

async function wait(ms: number) {
  await act(async () => vi.advanceTimersByTime(ms))
}

it('stands whole at the start of the feed and tucks under its top edge once the feed scrolls (BTN-2078)', async () => {
  expect(classes()).toEqual([])
  await scrollTo(200)
  expect(classes()).toEqual(['chat-continued--tucked'])
  await scrollTo(0)
  expect(classes()).toEqual([])
})

it('is one button that opens the chat it goes on from, its title in it (BTN-2078)', async () => {
  expect(button().textContent).toBe(`${t.chats.renew.continued}Earlier chat`)
  expect(pill().querySelector('.link-button')).toBeNull()
  await act(async () => button().click())
  expect(onOpen).toHaveBeenCalledWith(earlier)
})

it('carries its icon a second time as the mark of the tab, unheard by a screen reader (BTN-2243)', () => {
  const mark = button().querySelector('.chat-continued__mark')!
  expect(mark.querySelector('.icon')).not.toBeNull()
  expect(mark.getAttribute('aria-hidden')).toBe('true')
  expect(mark.textContent).toBe('')
})

it('slides out a moment after the pointer comes and tucks back a while after it leaves (BTN-2078)', async () => {
  await scrollTo(200)
  await point('pointerover')
  await wait(PEEK_SHOW_MS - 10)
  expect(classes()).toEqual(['chat-continued--tucked'])
  await wait(10)
  expect(classes()).toEqual(['chat-continued--tucked', 'chat-continued--out'])
  await point('pointerout')
  await wait(PEEK_HIDE_MS - 10)
  expect(classes()).toContain('chat-continued--out')
  await wait(10)
  expect(classes()).toEqual(['chat-continued--tucked'])
})

it('does not slide out for a pointer that only passes by (BTN-2078)', async () => {
  await scrollTo(200)
  await point('pointerover')
  await wait(PEEK_SHOW_MS / 2)
  await point('pointerout')
  await wait(PEEK_SHOW_MS + PEEK_HIDE_MS)
  expect(classes()).toEqual(['chat-continued--tucked'])
})

it('on a touch screen slides out on the first tap of the tab and opens the chat on the next (BTN-2078)', async () => {
  await scrollTo(200)
  await point('pointerover', 'touch')
  await wait(PEEK_SHOW_MS)
  expect(classes()).toEqual(['chat-continued--tucked'])
  await act(async () => button().click())
  expect(onOpen).not.toHaveBeenCalled()
  expect(classes()).toEqual(['chat-continued--tucked', 'chat-continued--out'])
  await act(async () => button().click())
  expect(onOpen).toHaveBeenCalledWith(earlier)
})

it('slides out on a tap beside the tab, within its reach, and opens nothing by such taps (BTN-2243)', async () => {
  await scrollTo(200)
  await act(async () => pill().click())
  expect(classes()).toEqual(['chat-continued--tucked', 'chat-continued--out'])
  await act(async () => pill().click())
  expect(classes()).toEqual(['chat-continued--tucked', 'chat-continued--out'])
  expect(onOpen).not.toHaveBeenCalled()
})

it('tucks back on a tap elsewhere (BTN-2078)', async () => {
  await scrollTo(200)
  await act(async () => button().click())
  expect(classes()).toContain('chat-continued--out')
  await act(async () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })))
  expect(classes()).toEqual(['chat-continued--tucked'])
})

it('stays a disabled button until the title is read (BTN-2078)', async () => {
  act(() => root.unmount())
  query.mockReturnValue(new Promise(() => {}))
  root = createRoot(feed)
  await act(async () => root.render(createElement(ChatContinued, { previous: earlier.id, onOpen })))
  expect(button().disabled).toBe(true)
  expect(button().textContent).toBe(`${t.chats.renew.continued}${t.chats.renew.previous}`)
})
