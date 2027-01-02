// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatCard } from '../../../src/chats/model.js'
import { fail } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { setPageSize } from '../ui/pageSize.js'
import { CHATS_HASH, useChatAddress } from './chatAddress.js'
import { ChatsPanel } from './ChatsPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
const command = vi.fn()
const query = vi.fn()
const read = vi.hoisted(() => vi.fn(async (_name: string, _body: { page?: number }): Promise<unknown> => ({ chats: [], total: 0, page: 0 })))
vi.mock('../live/context.js', () => ({
  useLive: () => ({ state: null, command, query, read }),
}))
const moveDraft = vi.hoisted(() => vi.fn())
vi.mock('./useChatDraft.js', () => ({ moveDraft }))
// The window of an early continue as a stub: its button hands over the chat the service made (BTN-1776).
vi.mock('./ChatContinueDialog.js', () => ({
  ChatContinueDialog: ({ chat, onContinued }: { chat: ChatCard; onContinued: (next: ChatCard) => void }) =>
    createElement('dialog', { open: true, className: 'continue-stub' }, createElement('button', { type: 'button', onClick: () => onContinued({ ...chat, id: `${chat.id}-next`, sessionId: null, state: 'new', previous: chat.id }) }, 'go')),
}))

// The chat window as a stub that names its chat (BTN-2056), opens the one it goes on from, closes on its cross (BTN-2071)
// and tells of a phone's back gesture (BTN-2117).
vi.mock('./ProjectChatWindow.js', () => ({
  ProjectChatWindow: ({ chat, onOpen, onClose, onBack }: { chat: ChatCard; onOpen: (chat: ChatCard) => void; onClose: () => void; onBack: () => void }) =>
    createElement(
      'dialog',
      { open: true, className: 'window-stub' },
      createElement('span', { className: 'window-stub__id' }, chat.id),
      createElement('button', { type: 'button', className: 'window-stub__previous', onClick: () => onOpen(archivedChat) }, 'previous'),
      createElement('button', { type: 'button', className: 'window-stub__close', onClick: onClose }, 'close'),
      createElement('button', { type: 'button', className: 'window-stub__back', onClick: onBack }, 'back'),
    ),
}))

const chat = (id: string, patch: Partial<ChatCard> = {}): ChatCard => ({
  id, project: 'project', title: id, agent: 'claude', account: 'global', model: null, effort: null, state: 'answered', context: null,
  last: null, lastAt: new Date().toISOString(), raisedAt: new Date().toISOString(), unread: false, sessionId: `${id}-session`, archivedAt: null, successor: null, previous: null,
  ...patch,
})

// Ids in the service's shape, so the address takes them for chats.
const ARCHIVED = 'chat-00000000000a'
const ACTIVE = 'chat-00000000000b'
const archivedChat = chat(ARCHIVED, { archivedAt: new Date().toISOString(), successor: ACTIVE })

let root: Root
let host: HTMLElement
const refresh = vi.fn()

async function render(chats: ChatCard[]) {
  await act(async () => root.render(createElement(ChatsPanel, { project: 'project', chats: { chats, choice: null, failed: false, refresh }, address: { linked: null, show: () => {}, back: () => {} }, onClose: () => {} })))
}

/** The page's wiring of the panel to the address, as `Project` does it: `#chats` or a chat's id opens the panel. */
let go: NavigateFunction
function Page({ chats }: { chats: ChatCard[] | null }) {
  const location = useLocation()
  go = useNavigate()
  const hash = decodeURIComponent(location.hash.slice(1))
  const address = useChatAddress(hash)
  const open = hash === CHATS_HASH || address.linked !== null
  return open ? createElement(ChatsPanel, { project: 'project', chats: { chats, choice: null, failed: false, refresh }, address, onClose: () => go({ hash: '' }) }) : null
}

/** The project page with the panel shut, then at `at`. */
async function page(chats: ChatCard[] | null, at: string) {
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/p/project', `/p/project${at}`], initialIndex: 1 }, createElement(Page, { chats }))))
}

const shownChat = () => document.querySelector('.window-stub__id')?.textContent ?? null
const panelOpen = () => document.querySelector('.panel.chats') !== null
const tabOpen = () => document.querySelector('.chats__head [role=tab][aria-selected="true"]')?.id ?? null
async function press(selector: string) {
  await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click())
}
async function back() {
  await act(async () => go(-1))
}

async function pick(id: string, label: string) {
  const item = [...host.querySelectorAll('.chats__item')].find((each) => each.querySelector('.chat-card__text')?.textContent === id)!
  await act(async () => item.querySelector<HTMLButtonElement>('.chat-card__more button')!.click())
  const line = [...item.querySelectorAll<HTMLButtonElement>('.more-menu__item')].find((each) => each.textContent === label)!
  await act(async () => line.click())
  return item
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  command.mockReset()
  query.mockReset()
  moveDraft.mockReset()
  refresh.mockReset()
  read.mockReset()
  vi.useRealTimers()
})

it('keeps the pager under the pointer while the first page of the archive is on its way back from the last (BTN-2639)', async () => {
  vi.useFakeTimers()
  read.mockImplementation(async (_name, body) => ({ chats: [chat(body.page === 1 ? 'last' : 'first')], total: 40, page: body.page ?? 0 }))
  await render([])
  await press('.chats__head [role=tab]:not([aria-selected="true"])')
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  await press(`.pager button[aria-label="${t.pager.next}"]`)
  read.mockImplementation(() => new Promise(() => {}))
  await press(`.pager button[aria-label="${t.pager.previous}"]`)
  expect(document.querySelector('.pager')).not.toBeNull()
})

it('pages the archive by the number of rows the tables take, with the arrows of a table (BTN-2794)', async () => {
  vi.useFakeTimers()
  read.mockImplementation(async (_name, body) => ({ chats: [chat('first')], total: 40, page: body.page ?? 0 }))
  await render([])
  await press('.chats__head [role=tab]:not([aria-selected="true"])')
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(document.querySelector('.pager')!.textContent).toContain(t.pager.range(1, 16, 40))
  await press(`.pager button[aria-label="${t.pager.last}"]`)
  expect(read).toHaveBeenLastCalledWith('chats/archive', { project: 'project', words: '', page: 2, size: 16 })
  await act(async () => setPageSize(50))
  expect(read).toHaveBeenLastCalledWith('chats/archive', { project: 'project', words: '', page: 0, size: 50 })
  await act(async () => setPageSize(16))
})

it('has no pager under an archive that fits one page (BTN-2794)', async () => {
  vi.useFakeTimers()
  read.mockImplementation(async () => ({ chats: [chat('first')], total: 16, page: 0 }))
  await render([])
  await press('.chats__head [role=tab]:not([aria-selected="true"])')
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(document.querySelector('.pager')).toBeNull()
})

it("archives a chat from its card's ⋯ without opening it: the card leaves, the list is read again (BTN-1775)", async () => {
  command.mockResolvedValue(undefined)
  await render([chat('first'), chat('second')])
  const item = await pick('first', t.chats.menu.archive)
  expect(command).toHaveBeenCalledWith('chats/hide', { id: 'first' })
  expect(item.classList.contains('chats__item--leaving')).toBe(true)
  expect(document.querySelector('dialog')).toBeNull()
  expect(refresh).toHaveBeenCalledOnce()
})

it('opens the chat the address names, an archived one too; one the service does not know leaves the list (BTN-2056, BTN-2071)', async () => {
  query.mockResolvedValue(archivedChat)
  await page([chat(ACTIVE)], `#${ACTIVE}`)
  expect(shownChat()).toBe(ACTIVE)
  expect(query).not.toHaveBeenCalled()
  await act(async () => root.unmount())
  root = createRoot(host)
  await page([chat(ACTIVE)], `#${ARCHIVED}`)
  await vi.waitFor(() => expect(shownChat()).toBe(ARCHIVED))
  expect(query).toHaveBeenCalledWith('chats/chat', { id: ARCHIVED })
  await act(async () => root.unmount())
  root = createRoot(host)
  query.mockRejectedValue(fail('chats.unknown', {}))
  await page([chat(ACTIVE)], '#chat-0000000000ff')
  await vi.waitFor(() => expect(panelOpen() && shownChat() === null).toBe(true))
})

it('steps back through the chats opened: a continuation, the chat it goes on from, back to it, the list, the panel shut; the tab stays (BTN-2071)', async () => {
  await page([chat(ACTIVE, { previous: ARCHIVED })], `#${CHATS_HASH}`)
  const tab = tabOpen()
  await press('.chat-card')
  expect(shownChat()).toBe(ACTIVE)
  await press('.window-stub__previous')
  expect(shownChat()).toBe(ARCHIVED)
  expect(tabOpen()).toBe(tab)
  expect(document.querySelector('.chats__search')).toBeNull()
  await back()
  expect(shownChat()).toBe(ACTIVE)
  await back()
  expect(shownChat()).toBeNull()
  expect(panelOpen()).toBe(true)
  await back()
  expect(panelOpen()).toBe(false)
})

it("closes the whole chat window on its cross, back to the list, whatever chats were opened before (BTN-2071)", async () => {
  await page([chat(ACTIVE, { previous: ARCHIVED })], `#${ACTIVE}`)
  await press('.window-stub__previous')
  await press('.window-stub__close')
  expect(shownChat()).toBeNull()
  expect(panelOpen()).toBe(true)
})

it("steps back on a phone's back gesture: to the chat this one was opened from, then the list, and leaves no step that opens a closed chat (BTN-2117)", async () => {
  await page([chat(ACTIVE, { previous: ARCHIVED })], `#${CHATS_HASH}`)
  await press('.chat-card')
  await press('.window-stub__previous')
  expect(shownChat()).toBe(ARCHIVED)
  await press('.window-stub__back')
  expect(shownChat()).toBe(ACTIVE)
  await press('.window-stub__back')
  expect(shownChat()).toBeNull()
  expect(panelOpen()).toBe(true)
  await back()
  expect(panelOpen()).toBe(false)
})

it('leaves a chat the page was opened on by a link for the list on the back gesture, not for what was before the page (BTN-2117)', async () => {
  await page([chat(ACTIVE)], `#${ACTIVE}`)
  await press('.window-stub__back')
  expect(shownChat()).toBeNull()
  expect(panelOpen()).toBe(true)
  await back()
  expect(panelOpen()).toBe(false)
})

it("continues a chat from its card's ⋯ in a window first; once continued the card leaves and the list is read again (BTN-1776)", async () => {
  await render([chat('first'), chat('second')])
  const item = await pick('first', t.chats.menu.continue)
  expect(command).not.toHaveBeenCalled()
  expect(item.classList.contains('chats__item--leaving')).toBe(false)
  expect(moveDraft).not.toHaveBeenCalled()
  await act(async () => document.querySelector<HTMLButtonElement>('.continue-stub button')!.click())
  // The unsent draft goes along with the chat (EKR-235).
  expect(moveDraft).toHaveBeenCalledExactlyOnceWith({ project: 'project', task: 'first' }, { project: 'project', task: 'first-next' })
  expect(document.querySelector('.continue-stub')).toBeNull()
  expect(item.classList.contains('chats__item--leaving')).toBe(true)
  expect(refresh).toHaveBeenCalledOnce()
})

it('deletes an empty chat from its card and gives the card back with the reason when the service refuses (BTN-1775)', async () => {
  command.mockRejectedValue(fail('chats.hasSession', {}))
  await render([chat('empty', { state: 'new', sessionId: null })])
  const item = await pick('empty', t.chats.menu.delete)
  expect(command).toHaveBeenCalledWith('chats/delete', { id: 'empty' })
  expect(item.classList.contains('chats__item--leaving')).toBe(false)
  expect(host.querySelector('[role=alert]')?.textContent).toBe(say({ code: 'chats.hasSession', params: {} }))
  expect(refresh).not.toHaveBeenCalled()
})
