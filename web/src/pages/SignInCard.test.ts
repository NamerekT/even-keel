// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SignInCard as Card } from '../../../src/sessions/signins.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { SignInDialog } from '../signin/SignInDialog.js'
import { signInOf } from '../signin/target.js'
import { SignInCard, useSignInEntry } from './SignInCard.js'
import type { FeedEntry } from './toolGroups.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const command = vi.fn(async () => {})
let live: unknown = null
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live, command }) }))

let address = ''
function Address() {
  address = useLocation().search
  return null
}
const opened = () => signInOf(new URLSearchParams(address))

const first = '2026-12-08T10:00:00.000Z'
const second = '2026-12-08T10:05:00.000Z'
const refusal = (at: string): FeedEntry => ({ kind: 'line', line: { kind: 'error', at, text: 'Login expired · Please run /login' } })
const feed: FeedEntry[] = [
  { kind: 'line', line: { kind: 'prompt', at: first, text: 'Run the tests' } },
  refusal(first),
  refusal(second),
]

function card(over: Partial<Card> = {}): Card {
  return { sessionId: 'session-1', phase: 'out', at: second, account: 'folder-1', agent: 'claude', ...over }
}

interface ChatProps {
  entries: FeedEntry[]
  own?: () => void
  leave?: () => void
}

/** A chat's feed as `TranscriptLines` draws it: the card at its entry, or a mark when there is none. */
function Chat({ entries, own, leave = () => {} }: ChatProps) {
  const entry = useSignInEntry('session-1', entries, own, leave)
  if (entry === undefined) return createElement('p', { className: 'no-card' })
  return createElement('div', { className: 'entry', 'data-at': String(entry.at) }, createElement(SignInCard, { card: entry.card, onOther: entry.onOther, otherTip: entry.otherTip }))
}

let root: Root
let host: HTMLElement
beforeEach(() => {
  command.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

/** `window` — the hub's accounts and machines, with which the page draws the sign-in window the card opens. */
async function draw(signIns: Card[], props: ChatProps, window?: Partial<EvenKeelState>) {
  live = { signIns, ...window }
  const page = createElement('div', null, createElement(Chat, props), createElement(Address),
    window === undefined ? null : createElement(SignInDialog, { state: live as EvenKeelState }))
  const routes = createElement(Routes, null,
    createElement(Route, { path: '/accounts', element: createElement('p', { className: 'accounts-page' }) }),
    createElement(Route, { path: '*', element: page }))
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/p/project-1'] }, routes)))
}

/** The folder of the card on the hub, on a long token or a key that Even Keel replaces. */
const hubWith = (way: 'token' | 'key', agent: string): Partial<EvenKeelState> => ({
  account: {
    accounts: [{
      key: 'folder-1', name: null, agent, global: false, apiKey: way === 'key', keyReplaceable: true, status: null,
      usage: { state: 'ok', reason: null, since: null }, ...(way === 'token' && { longToken: { until: null } }),
    }],
    login: null,
  } as unknown as EvenKeelState['account'],
})

const buttons = () => [...host.querySelectorAll('button')].map((button) => button.textContent)
const press = (text: string) => act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent === text)?.click())

it('stands on the newest refusal of its time and arms the wait by "Sign in"', async () => {
  await draw([card()], { entries: feed })
  expect(host.querySelector('.entry')?.getAttribute('data-at')).toBe('2')
  expect(buttons()).toEqual([t.session.signIn.other, t.session.signIn.signIn])
  expect(host.querySelectorAll('.button--primary')).toHaveLength(1)
  await press(t.session.signIn.signIn)
  expect(command).toHaveBeenCalledWith('session/signin', { sessionId: 'session-1' })
  expect(opened()).toMatchObject({ on: 'hub', agent: 'claude', folder: 'folder-1' })
})

it('stands at the feed\'s end while it asks for the sign-in, and is gone once it went on', async () => {
  await draw([card({ at: '2026-12-08T11:00:00.000Z' })], { entries: feed })
  expect(host.querySelector('.entry')?.getAttribute('data-at')).toBe('-1')
  await draw([card({ phase: 'continued', at: '2026-12-08T11:00:00.000Z' })], { entries: feed })
  expect(host.querySelector('.no-card')).not.toBeNull()
})

it('waits with "Don\'t continue" alone while a sign-in window runs', async () => {
  await draw([card({ phase: 'waiting', signingIn: true })], { entries: feed })
  expect(buttons()).toEqual([t.session.signIn.stop])
  await press(t.session.signIn.stop)
  expect(command).toHaveBeenCalledWith('session/signin/cancel', { sessionId: 'session-1' })
})

async function typeKey(value: string) {
  const input = host.querySelector('dialog input') as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => host.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
}

it.each([
  { way: 'token' as const, agent: 'claude', word: 'longToken' as const },
  { way: 'key' as const, agent: 'claude', word: 'key' as const },
  { way: 'key' as const, agent: 'copilot', word: 'token' as const },
])('arms the wait and asks the new $word of a folder on the hub, with no browser sign-in', async ({ way, agent, word }) => {
  await draw([card({ way, agent })], { entries: feed }, hubWith(way, agent))
  expect(buttons()).toEqual([t.session.signIn.other, t.account.replaceKey[word]])
  await press(t.account.replaceKey[word])
  expect(command).toHaveBeenCalledWith('session/signin', { sessionId: 'session-1' })
  await typeKey('sk-fake-new')
  expect(command).toHaveBeenLastCalledWith('account/key', { account: 'folder-1', key: 'sk-fake-new' })
  expect(host.querySelector('dialog')).toBeNull()
})

it('puts the new token into the folder of the machine the session runs on, while the card waits', async () => {
  const machine = { machine: 'machine-1', name: 'Example laptop', online: true, login: null, missing: [], accounts: [{ key: 'folder-1', agent: 'claude', email: null, signedIn: false, longToken: true as const }] }
  await draw([card({ way: 'token', machine: 'machine-1', phase: 'waiting' })], { entries: feed }, { ...hubWith('token', 'claude'), machineSignIns: [machine] })
  expect(buttons()).toEqual([t.session.signIn.stop, t.account.replaceKey.longToken])
  await press(t.account.replaceKey.longToken)
  await typeKey('sk-fake-new')
  expect(command).toHaveBeenLastCalledWith('machines/account/key', { machine: 'machine-1', account: 'folder-1', key: 'sk-fake-new' })
})

it('offers only another account where the key is kept outside Even Keel', async () => {
  await draw([card({ way: 'outside' })], { entries: feed })
  expect(buttons()).toEqual([t.session.signIn.other])
})

it('"Another account…" of a task\'s chat closes the window and opens the accounts page', async () => {
  const leave = vi.fn()
  await draw([card({ phase: 'failed' })], { entries: feed, leave })
  expect(buttons()).toEqual([t.session.signIn.other])
  await press(t.session.signIn.other)
  expect(leave).toHaveBeenCalledOnce()
  expect(host.querySelector('.accounts-page')).not.toBeNull()
})

it('"Another account…" of a project chat opens its own dialog and stays', async () => {
  const own = vi.fn()
  const leave = vi.fn()
  await draw([card()], { entries: feed, own, leave })
  await press(t.session.signIn.other)
  expect(own).toHaveBeenCalledOnce()
  expect(leave).not.toHaveBeenCalled()
  expect(host.querySelector('.accounts-page')).toBeNull()
})
