// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { ChatMachines } from '../../../src/chats/model.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { NewChatDialog } from './NewChatDialog.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const MAIL = 'jane.roe@example.org'
const folder = (key: string, fields: Partial<AccountEntry> = {}): AccountEntry => ({
  key, name: null, agent: 'claude', global: false, error: null, loginExpiresAt: null, needsLogin: false, removing: false, apiKey: false,
  limits: null, sessions: [], projects: [], configPending: false, usage: { state: 'ok', reason: null, since: null },
  status: { loggedIn: true, authMethod: 'claude.ai', email: MAIL, orgName: null, subscriptionType: 'max' },
  ...fields,
}) as AccountEntry

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

/** "New session" over one machine elsewhere with these folders, the project's last choice on `last`. */
async function open(accounts: AccountEntry[], last: string): Promise<HTMLElement> {
  const fake = createFakeSource('?delay=0')
  const panel = { ...fake.snapshot().state!.account, active: 'other', accounts }
  const answer: ChatMachines = { picked: 'machine-1', machines: [{ id: 'machine-1', name: 'Example laptop', own: false, block: null, accounts: panel }] }
  const source = { ...fake, query: async (name: string, body: Record<string, unknown>) => (name === 'chats/machines' ? answer : fake.query(name, body)) } as LiveSource
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const dialog = createElement(NewChatDialog, { project: 'ABC', choice: { account: last, model: null, effort: null }, onClose: () => {}, onStarted: () => {} })
  await act(async () => root!.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: dialog }))))
  await vi.waitFor(() => expect(host.querySelector('input[name="account"]')).not.toBeNull())
  // Every agent unfolded: a folded one draws no rows.
  for (const toggle of host.querySelectorAll<HTMLButtonElement>('.new-chat__toggle[aria-expanded="false"]')) await act(async () => toggle.click())
  return host
}

const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[name="account"]')]
const keys = (host: HTMLElement) => rows(host).map((input) => input.value).sort()
const picked = (host: HTMLElement) => rows(host).find((input) => input.checked)?.value
const folders = (host: HTMLElement) => [...host.querySelectorAll('.new-chat__folder')].map((each) => each.textContent).sort()

const shared = folder('global', { global: true })
const token = folder('token', { spare: true })
const other = folder('other', { status: { loggedIn: true, authMethod: 'claude.ai', email: 'other@example.org', orgName: null, subscriptionType: 'max' } })

describe('a spare long-token folder in "New session" (BTN-2696)', () => {
  it('is not listed, so the account is one row with no folder beside its name', async () => {
    const host = await open([shared, token], 'global')
    expect(keys(host)).toEqual(['global'])
    expect(folders(host)).toEqual([])
  })

  it('is listed once the shared sign-in ended and the mark is gone', async () => {
    const out = folder('global', { global: true, needsLogin: true })
    const host = await open([out, folder('token')], 'global')
    expect(keys(host)).toEqual(['token'])
    expect(picked(host)).toBe('token')
  })

  it("offers the machine's shared ~/.claude for a last choice on it, not the first account", async () => {
    const host = await open([other, shared, token], 'token')
    expect(picked(host)).toBe('global')
  })
})

describe('two folders of one name in "New session" (BTN-2696)', () => {
  const codex = (key: string, fields: Partial<AccountEntry> = {}) => folder(key, { agent: 'opencode', ...fields })

  it('keeps both, each with its folder beside the name', async () => {
    const host = await open([shared, codex('opencode-a'), codex('opencode-b')], 'global')
    expect(keys(host)).toEqual(['global', 'opencode-a', 'opencode-b'])
    expect(folders(host)).toEqual(['opencode-a', 'opencode-b'])
  })

  it('names the shared folder by its path', async () => {
    const host = await open([shared, folder('token')], 'global')
    expect(folders(host)).toEqual(['token', '~/.claude'])
  })
})
