// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConsentCard } from '../../../src/browser/consents.js'
import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { ChatFrame } from './ChatSidePanel.js'
import type { ChatTab } from './chatTabs.js'
import { useConsentShown, useTabAsks } from './consentPlace.js'
import { ConsentSpot } from './ConsentSpot.js'
import { tabViews, useChatPanel, type ChatPanelState } from './useChatPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const OWNER = 'ABC/ABC-5'
const TAB: ChatTab = { kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' }
const OTHER: ChatTab = { ...TAB, ref: 'second', title: 'Docs' }
const PRESS: ConsentCard = { id: 'c-1', project: 'ABC', task: 'ABC-5', chat: null, tab: 'main', site: 'shop.example.com', kind: 'press', label: 'Pay now', address: 'https://shop.example.com/checkout', since: '2026-12-25T10:00:00Z' }
const SECRET: ConsentCard = { ...PRESS, id: 'c-9', kind: 'secret', secret: 'SHOP_PASSWORD', origin: 'https://shop.example.com' }

let host: HTMLElement
let root: Root
let panel: ChatPanelState
let path: string
let overChat: boolean
let snapshot: { state: EvenKeelState; link: string }
let listeners: Set<() => void>
const command = vi.fn<LiveSource['command']>()
const source = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  snapshot: () => snapshot,
  command: (name: string, body?: Record<string, unknown>) => command(name, body),
} as unknown as LiveSource

const stateOf = (cards: ConsentCard[], own: string[]) => ({ browserConsents: cards, config: { projects: { ABC: { browser: { own, allowed: [] } } } } }) as unknown as EvenKeelState
/** The hub's state changed. */
const tell = (cards: ConsentCard[], own: string[] = []) =>
  act(async () => {
    snapshot = { state: stateOf(cards, own), link: 'live' }
    for (const each of listeners) each()
  })

function Field() {
  return createElement('div', { className: 'field' }, createElement(ConsentSpot, { owner: OWNER, shown: useConsentShown(OWNER) }))
}
function TabView({ tab }: { tab: ChatTab }) {
  const asks = useTabAsks(OWNER, tab.ref)
  return createElement('div', { className: 'tab', 'data-asks': asks }, createElement(ConsentSpot, { owner: OWNER, shown: useConsentShown(OWNER, tab.ref), onTab: true }))
}
function Chat({ narrow, field }: { narrow: boolean; field: boolean }) {
  panel = useChatPanel(OWNER, narrow)
  const { pathname, search } = useLocation()
  path = pathname + search
  return createElement(ChatFrame, { panel, narrow, onClose: () => {}, children: createElement('div', { className: 'session-window__body' }, field && createElement(Field)) })
}

const show = (narrow = false, field = true) =>
  act(async () => root.render(createElement(StrictMode, null, createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: createElement(Chat, { narrow, field }) })))))
const does = (step: () => unknown) => act(async () => void (await step()))
/** What folds away is there until it has folded, but no more shown. */
const shown = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].filter((each) => each.closest('[inert]') === null)
const card = () => shown('.consent')[0]
const note = () => shown('.consent-done')[0]
const places = () => shown('.consent').map((each) => (each.closest('.tab') === null ? 'chat' : 'tab'))
const button = (name: string) => shown('button').find((each) => each.textContent === name)
const press = (name: string) => does(() => button(name)!.click())
const menu = () => shown('.consent__menu button').map((each) => each.querySelector('.more-menu__label')!.textContent)
const pick = async (at: number) => {
  await press("Don't ask…")
  await does(() => shown('.consent__menu button')[at]!.click())
}

beforeEach(() => {
  localStorage.clear()
  listeners = new Set()
  snapshot = { state: stateOf([], []), link: 'live' }
  overChat = false
  command.mockReset().mockResolvedValue(undefined)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: overChat && query.includes('802px'), addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  tabViews.page = TabView
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete tabViews.page
  vi.restoreAllMocks()
})

describe("“Don't ask…” of the browser's card (BTN-2448)", () => {
  it.each([
    ['open', 'browserAskForeign', 'Opening a foreign site'],
    ['press', 'browserAskRisky', 'Risky buttons'],
    ['send', 'browserAskSend', 'Sending data to a foreign site'],
    ['file', 'browserAskFiles', 'Giving files to a foreign site'],
  ] as const)('of a question to %s names its site and leads to its own switch, the card left to wait', async (kind, setting, label) => {
    await show()
    await tell([{ ...PRESS, kind }])
    await press("Don't ask…")
    expect(menu()).toEqual(['On shop.example.com', 'Anywhere…'])
    expect(shown('.consent__menu .consent__about')[1]!.textContent).toContain(`“${label}”`)
    await does(() => shown('.consent__menu button')[1]!.click())
    expect(path).toBe(`/settings?setting=${setting}`)
    expect(command).not.toHaveBeenCalled()
    expect(card()).toBeDefined()
  })

  it('is not there on a secret', async () => {
    await show()
    await tell([SECRET])
    expect(card()).toBeDefined()
    expect(button("Don't ask…")).toBeUndefined()
  })

  it('names the site with its port and subdomain as it is added', async () => {
    await show()
    await tell([{ ...PRESS, site: 'pay.shop.example.com:8443' }])
    await press("Don't ask…")
    expect(menu()[0]).toBe('On pay.shop.example.com:8443')
  })

  it('leaves a line with the way back in place of the card', async () => {
    await show()
    await tell([PRESS])
    command.mockImplementation(async (name) => (name === 'consent/ownSite' ? tell([], ['shop.example.com']) : tell([], [])))
    await pick(0)
    expect(command).toHaveBeenCalledExactlyOnceWith('consent/ownSite', { id: 'c-1' })
    expect(card()).toBeUndefined()
    expect(note()!.textContent).toContain('shop.example.com no longer asks in this project')
    await press('Ask again')
    expect(command).toHaveBeenLastCalledWith('consent/askAgain', { project: 'ABC', site: 'shop.example.com' })
    expect(note()).toBeUndefined()
  })

  it('keeps the card with the reason when the hub refused', async () => {
    await show()
    await tell([PRESS])
    command.mockRejectedValue(fail('browser.consentGone', {}))
    await pick(0)
    expect(shown('.consent [role=alert]')).toHaveLength(1)
    expect(note()).toBeUndefined()
  })

  it('keeps the line with the reason when the way back is refused', async () => {
    await show()
    await tell([PRESS])
    command.mockImplementationOnce(async () => tell([], ['shop.example.com']))
    await pick(0)
    command.mockRejectedValue(fail('browser.consentGone', {}))
    await press('Ask again')
    expect(shown('.consent-done [role=alert]')).toHaveLength(1)
  })

  it('gives the place of the line to the next question of another site, and none to a card of the same one', async () => {
    await show()
    const second = { ...PRESS, id: 'c-2' }
    await tell([PRESS, second])
    command.mockImplementationOnce(async () => tell([second], ['shop.example.com']))
    await pick(0)
    expect(card()).toBeUndefined()
    expect(note()).toBeDefined()
    await tell([{ ...PRESS, id: 'c-3', site: 'forms.example.com' }], ['shop.example.com'])
    expect(note()).toBeUndefined()
    expect(card()!.getAttribute('aria-label')).toContain('forms.example.com')
    await tell([], ['shop.example.com'])
    expect(note()).toBeUndefined()
  })

  it('still asks for a secret of the site just added', async () => {
    await show()
    await tell([PRESS, SECRET])
    command.mockImplementationOnce(async () => tell([SECRET], ['shop.example.com']))
    await pick(0)
    expect(card()!.getAttribute('aria-label')).toContain('SHOP_PASSWORD')
  })

  it("takes the line away once the site is off the project's own elsewhere", async () => {
    await show()
    await tell([PRESS])
    command.mockImplementationOnce(async () => tell([], ['shop.example.com']))
    await pick(0)
    await tell([], [])
    expect(note()).toBeUndefined()
  })
})

describe('the files of a card', () => {
  const files = ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf', 'e.pdf']

  it('are three and how many more, and all of them on a press', async () => {
    await show()
    await tell([{ ...PRESS, kind: 'file', files }])
    expect(card()!.querySelector('dd')!.textContent).toBe('a.pdf, b.pdf, c.pdf +2')
    await press('+2')
    expect(card()!.querySelector('dd')!.textContent).toBe(files.join(', '))
    expect(command).not.toHaveBeenCalled()
  })

  it('are all there when they are three', async () => {
    await show()
    await tell([{ ...PRESS, kind: 'file', files: files.slice(0, 3) }])
    expect(card()!.querySelector('dd')!.textContent).toBe('a.pdf, b.pdf, c.pdf')
  })
})

describe('one question, one place', () => {
  const beside = async (narrow = false) => {
    await show(narrow)
    await does(() => panel.open(TAB))
    await tell([PRESS])
  }

  it('is in the chat beside its tab, in the colour of the tab, and grey once the tab is closed or another is on view', async () => {
    await beside()
    expect(places()).toEqual(['chat'])
    const before = card()!
    expect(before.classList.contains('consent--beside')).toBe(true)
    expect(host.querySelector<HTMLElement>('.tab')!.dataset.asks).toBe('true')
    await does(() => panel.open(OTHER))
    expect(places()).toEqual(['chat'])
    expect(card()).toBe(before)
    expect(before.classList.contains('consent--beside')).toBe(false)
    expect(host.querySelector<HTMLElement>('.tab')!.dataset.asks).toBe('false')
    await does(() => panel.show(false))
    expect(card()).toBe(before)
    expect(before.classList.contains('consent--beside')).toBe(false)
  })

  it('stays in the small chat over the whole tab, and goes to the tab while the chat is a bubble', async () => {
    await beside()
    await does(() => panel.expand(true))
    expect(places()).toEqual(['chat'])
    await does(() => panel.fold(true))
    expect(places()).toEqual(['tab'])
    expect(card()!.classList.contains('consent--beside')).toBe(false)
    await does(() => panel.fold(false))
    expect(places()).toEqual(['chat'])
  })

  it.each([
    ['a phone', true, false],
    ['a window where the panel lies over the chat', false, true],
  ])('is on the tab on %s, and in the chat with the panel away', async (_name, narrow, over) => {
    overChat = over
    await beside(narrow)
    // On a phone the panel opens at a press alone.
    if (!panel.shown) await does(() => panel.show(true))
    expect(places()).toEqual(['tab'])
    await does(() => panel.show(false))
    expect(places()).toEqual(['chat'])
  })

  it('is on the tab where the chat has no field', async () => {
    await show(false, false)
    await does(() => panel.open(TAB))
    await tell([PRESS])
    expect(places()).toEqual(['tab'])
  })

  it("tells the tab of a secret's question too", async () => {
    await show()
    await does(() => panel.open(TAB))
    await tell([SECRET])
    expect(host.querySelector<HTMLElement>('.tab')!.dataset.asks).toBe('true')
  })
})
