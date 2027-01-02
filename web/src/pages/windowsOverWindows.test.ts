// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams, type Location, type NavigateFunction } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n/index.js'
import { BasementSlot } from '../layout/Basement.js'
import { MachineFilterProvider } from '../layout/MachineFilter.js'
import { LiveProvider, useLive } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { topWindow, watchWindows } from '../ui/windowStack.js'
import { Project } from './Project.js'
import { transcriptWindowChunk } from './chunks.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const SEARCH = '?delay=0&reportsState=on&chain=ask'
const source = createFakeSource(SEARCH)
const state = source.snapshot().state!
const project = state.projects[0]!
const task = `${state.taskPrefixes[project] ?? state.projectKeys[project] ?? 'ABC'}-5`
const REPORT = `/p/${project}?report=${project}.day-0`

let root: Root
let unwatch: () => void
let go: NavigateFunction
let at: Location

const step = async (run: () => void) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
}

const shown = (selector: string) => document.querySelector<HTMLElement>(`${selector}:not([data-window-leaving])`)

/** What the loader and a chunk bring in their own time. */
async function until(selector: string) {
  for (let tries = 0; tries < 200 && shown(selector) === null; tries++) await step(() => {})
  if (shown(selector) === null) throw new Error(`no ${selector}`)
}

const REPORT_WINDOW = '.report-dialog--report'
const CARD = '.task-card'
const CHAT = '.transcript'

const windows = () => ({ report: shown(REPORT_WINDOW) !== null, card: shown(CARD) !== null, chat: shown(CHAT) !== null })
const onTop = () => ([['report', REPORT_WINDOW], ['card', CARD], ['chat', CHAT]] as const).find(([, selector]) => topWindow()?.matches(selector))?.[0] ?? null

const press = async (selector: string) => {
  await until(selector)
  await step(() => shown(selector)!.click())
}
const escape = (selector: string) => step(() => shown(selector)!.dispatchEvent(new Event('cancel', { cancelable: true })))
/** happy-dom closes a dialog on no request of its own: what Escape does to a chat's window. */
const closeChat = () => step(() => (shown(CHAT) as HTMLDialogElement).close())
const back = () => step(() => void go(-1))

const chatButton = `${REPORT_WINDOW} .report-table--waits button.button--small`
const cardChatButton = `${CARD} .task-card__callout--question button`
const openCardButton = `${CHAT} .chat-task__foot button`
const taskKey = `${REPORT_WINDOW} .report-table--waits .report-key`

async function render(entry: string) {
  function Page() {
    go = useNavigate()
    at = useLocation()
    const { state } = useLive()
    const id = useParams().id!
    return state === null ? null : createElement(Project, { state, project: id })
  }
  const host = document.body.appendChild(document.createElement('div'))
  const basement = document.body.appendChild(document.createElement('div'))
  const routes = createElement(Routes, null, createElement(Route, { path: '/p/:id', element: createElement(Page) }))
  const app = createElement(LiveProvider, { source, children: createElement(MachineFilterProvider, null, createElement(BasementSlot.Provider, { value: basement }, routes)) })
  root = createRoot(host)
  await step(() => root.render(createElement(MemoryRouter, { initialEntries: [entry] }, app)))
}

beforeEach(async () => {
  setLanguage('en')
  localStorage.setItem('even-keel.chat.taskPanel', 'open')
  // A tip of the card opens as a popover, which happy-dom has not.
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })
  await transcriptWindowChunk.load()
  unwatch = watchWindows()
})

afterEach(async () => {
  await act(async () => root.unmount())
  unwatch()
  localStorage.clear()
  document.body.innerHTML = ''
})

describe('a window opened from a window lies over it (BTN-2792)', () => {
  it('report → chat → card: each closes alone, back down to the report', async () => {
    await render(REPORT)
    await until(chatButton)
    const before = `${at.search}${at.hash}`
    await press(chatButton)
    await until(CHAT)
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: true }, 'chat'])

    await press(openCardButton)
    await until(CARD)
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: true }, 'card'])

    await escape(CARD)
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: true }, 'chat'])
    await closeChat()
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: false }, 'report'])
    expect(`${at.search}${at.hash}`).toBe(before)
  })

  it('report → card → chat: the chat lies over the card, and "back" takes them one at a time', async () => {
    await render(REPORT)
    await press(taskKey)
    await until(CARD)
    await press(cardChatButton)
    await until(CHAT)
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: true }, 'chat'])
    const card = shown(CARD)

    await back()
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: false }, 'card'])
    expect(shown(CARD)).toBe(card)
    await back()
    expect(windows()).toEqual({ report: true, card: false, chat: false })
  })

  it('card → chat → card: the card comes over the chat, and closing it returns to the chat over the card', async () => {
    await render(REPORT)
    await press(taskKey)
    await press(cardChatButton)
    await press(openCardButton)
    expect(onTop()).toBe('card')

    await escape(CARD)
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: true }, 'chat'])
    await closeChat()
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: false }, 'card'])
  })

  // The rows of "Cost" (BTN-2793).
  it('a chat and a task of the cost block open over the report, which keeps its address', async () => {
    await render(REPORT)
    await until(`${REPORT_WINDOW} .report-spent`)
    const before = `${at.search}${at.hash}`

    await press(`${REPORT_WINDOW} .report-spent button.report-chat`)
    await until(CHAT)
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: true }, 'chat'])
    await closeChat()
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: false }, 'report'])
    expect(`${at.search}${at.hash}`).toBe(before)

    await press(`${REPORT_WINDOW} .report-spent button.report-key:not(.report-chat)`)
    await until(CARD)
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: false }, 'card'])
  })

  it('the chat button of a card over that chat goes back to it', async () => {
    await render(REPORT)
    await press(chatButton)
    await press(openCardButton)
    await until(CARD)
    await press(cardChatButton)
    expect([windows(), onTop()]).toEqual([{ report: true, card: false, chat: true }, 'chat'])
  })

  it('a link with all the windows opens them with the chat on top', async () => {
    await render(`${REPORT}&task=${task}&talk=${task}#${task}`)
    await until(CHAT)
    await until(CARD)
    await until(REPORT_WINDOW)
    await step(() => {})
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: true }, 'chat'])
    await closeChat()
    expect([windows(), onTop()]).toEqual([{ report: true, card: true, chat: false }, 'card'])
    expect(at.search).not.toContain('talk=')
  })
})
