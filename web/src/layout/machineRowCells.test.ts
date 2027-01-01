import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AccountView } from '../../../src/account/model.js'
import type { MachineCard, MachineCardAccount } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { FAKE_LIMITS } from '../live/fakeAccounts.js'
import { formatTokens } from '../format.js'
import { machineAccountView, machineSums } from '../machineAccountView.js'
import { formatUsd } from '../stats/format.js'
import { AccountGroups } from './accountRows.js'
import type { Spend, Tokens } from './accountParts.js'
import type { MachineRows } from './machineRows.js'

vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null, command: vi.fn() }) }))
vi.mock('../ui/ProjectLabel.js', () => ({ useProjectLabel: () => (id: string) => id }))
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }))

const now = new Date()
const hub: AccountView = { active: '', accounts: [], pool: [], apps: [], login: null, loginBlock: null, missing: [] }
const openCode = (key: string, providers: string | null, patch: Partial<MachineCardAccount> = {}): MachineCardAccount => ({
  key, agent: 'opencode', email: null, name: key, signedIn: true, limits: null, openCode: { authMethod: 'oauth', providers }, ...patch,
})
const router = openCode('router', 'openrouter', { apiKey: true, paysPerToken: true })

/** The machine's `/accounts` over `accounts`, its sums as the page takes them from the hub's answer. */
function render(accounts: MachineCardAccount[], { spend = null, tokens = null, page = true }: { spend?: Spend; tokens?: Tokens; page?: boolean } = {}): string {
  const card = { id: 'm1', name: 'Example desktop', color: '#7a8fa6', own: false, online: true, offlineSince: null, gitUser: true, agents: [],
    limitedUntil: {}, projects: [], accounts, active: null } as MachineCard
  const rows = machineAccountView(hub, card, undefined)
  const machine: MachineRows = { ...rows, card, hub, uses: new Map(), signIn: () => null, busy: false, online: true, addOff: false, failure: null,
    send: async () => true, route: (send) => send, switchOff: () => undefined }
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AccountGroups, { view: rows.view, now, send: async () => true, sending: false,
    spend: machineSums(spend, machine), tokens: machineSums(tokens, machine), page, machine })))
}

const noWindows = (html: string) => {
  expect(html).not.toContain('account-meter__bar')
  expect(html).not.toContain(`<strong>${t.limits.noData}`)
}

describe("a machine's row shows what its group's head names (BTN-2721)", () => {
  it.each([true, false])("gives a key the dollars of the machine's own folder, never the hub's of the same name (page: %s)", (page) => {
    const html = render([router], { spend: { router: { day: 99, month: 999 }, 'router@m1': { day: 1.25, month: 20.5 }, 'router@m2': { day: 77, month: 777 } }, page })
    noWindows(html)
    expect(html).toContain(`>${t.account.tokensToday}<`)
    expect(html).toContain(`<strong>${formatUsd(1.25)}</strong>`)
    expect(html).toContain(`<strong>${formatUsd(20.5)}</strong>`)
    expect(html).not.toContain(formatUsd(99))
    expect(html).not.toContain(formatUsd(77))
  })

  it.each([
    ['OpenCode Zen', openCode('zen', null)],
    ['ChatGPT in OpenCode', openCode('chatgpt', 'openai')],
    ['Copilot', { ...openCode('global', null), agent: 'copilot', openCode: undefined } as MachineCardAccount],
  ])('gives %s with no window its tokens', (_, account) => {
    const html = render([account], { tokens: { [`${account.key}@m1`]: { day: 1_200_000, month: 34_000_000 } } })
    noWindows(html)
    expect(html).toContain(`>${t.account.tokensToday}<`)
    expect(html).toContain(`<strong>${formatTokens(1_200_000)}</strong>`)
    expect(html).toContain(`<strong>${formatTokens(34_000_000)}</strong>`)
  })

  it('has a dash where nothing of the machine is counted', () => {
    const html = render([router], { spend: { router: { day: 99, month: 999 } } })
    noWindows(html)
    expect(html.match(/<strong>—<\/strong>/g)).toHaveLength(2)
  })

  it("shows what is left of the key and the account's balance", () => {
    const at = now.toISOString()
    const html = render([{ ...router, keyLimit: { remaining: 7.42, limit: 10, reset: 'monthly', at }, balance: { usd: 12.3, at } }])
    expect(html).toContain(`>${t.account.keyLeft}<`)
    expect(html).toContain(formatUsd(7.42))
    expect(html).toContain(formatUsd(12.3))
  })

  it('puts a cloud folder in the group of its cloud, with dollars', () => {
    const html = render([{ key: 'cloud', agent: 'claude', email: null, name: 'Cloud', signedIn: true, limits: null, paysPerToken: true,
      cloud: { cloud: 'bedrock', region: 'us-east-1', way: 'profile', models: {}, shortLived: false } }])
    noWindows(html)
    expect(html).toContain(t.account.access.bedrock)
  })

  it("names the head after the rows signed in there, not a signed-out folder's", () => {
    const html = render([openCode('chatgpt', 'openai'), openCode('out', 'openai', { signedIn: false, apiKey: true })])
    expect(html).toContain(`>${t.account.tokensToday}<`)
  })

  it('keeps the windows of a subscription', () => {
    const html = render([{ key: 'john', agent: 'claude', email: 'john@example.com', name: null, signedIn: true, limits: FAKE_LIMITS }])
    expect(html).toContain(`>${t.account.limitsLabel}<`)
    expect(html).toContain(t.limits.fiveHour)
    expect(html).toContain('account-meter__bar')
  })
})

describe('machineSums', () => {
  const machine = { card: { id: 'm1' }, folders: new Map([['claude:a', 'a'], ['claude:b', 'b']]) }

  it("takes the machine's folders by the row's key, zero for one idle while another was counted", () => {
    expect(machineSums({ a: { day: 9, month: 9 }, 'a@m1': { day: 1, month: 2 } }, machine)).toEqual({ 'claude:a': { day: 1, month: 2 } })
  })

  it('knows nothing of a machine none of whose sessions are counted', () => {
    expect(machineSums({ a: { day: 9, month: 9 }, 'a@m12': { day: 1, month: 2 } }, machine)).toBeNull()
  })

  it('passes on an answer still read or without data', () => {
    expect(machineSums(undefined, machine)).toBeUndefined()
    expect(machineSums(null, machine)).toBeNull()
  })
})
