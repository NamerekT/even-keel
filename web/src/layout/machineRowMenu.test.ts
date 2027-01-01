import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AccountView } from '../../../src/account/model.js'
import type { MachineCard, MachineCardAccount } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { FAKE_LIMITS } from '../live/fakeAccounts.js'
import { machineAccountView } from '../machineAccountView.js'
import { AccountGroups } from './accountRows.js'
import type { MachineRows } from './machineRows.js'

vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null, command: vi.fn() }) }))
vi.mock('../ui/ProjectLabel.js', () => ({ useProjectLabel: () => (id: string) => id }))
// A phone with every row menu open: the menu renders its items only then.
vi.mock('./useNarrow.js', async (importOriginal) => ({ ...await importOriginal<typeof import('./useNarrow.js')>(), useNarrow: () => true }))
vi.mock('../ui/usePopoverMenu.js', () => ({
  usePopoverMenu: () => ({ open: true, setOpen: () => {}, root: { current: null }, button: { current: null }, menu: { current: null }, onKeyDown: () => {} }),
}))
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }))

const now = new Date()
const hub: AccountView = { active: '', accounts: [], pool: [], apps: [], login: null, loginBlock: null, missing: [] }
const subscription: MachineCardAccount = { key: 'john', agent: 'claude', email: 'john@example.com', name: null, signedIn: true, limits: FAKE_LIMITS }

/** The machine's `/accounts` over one account, with its row menu open. */
function render(account: MachineCardAccount, online = true): string {
  const card = { id: 'm1', name: 'Example desktop', color: '#7a8fa6', own: false, online, offlineSince: null, gitUser: true, agents: [],
    limitedUntil: {}, projects: [], accounts: [account], active: null } as MachineCard
  const rows = machineAccountView(hub, card, undefined)
  const machine: MachineRows = { ...rows, card, hub, uses: new Map(), signIn: () => null, busy: false, online, addOff: false, failure: null,
    send: async () => true, route: (send) => send, switchOff: () => undefined }
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AccountGroups, { view: rows.view, now, send: async () => true, sending: false,
    spend: null, tokens: null, page: true, machine })))
}

describe("a machine's row menu on a phone holds the counters its row hides (BTN-2765)", () => {
  it('puts the windows at the head of the menu of an account the machine is signed in to', () => {
    const html = render(subscription)
    expect(html).toContain('account-row__menu-head')
    expect(html).toContain('account-row__meters')
  })

  it('keeps them beside the notice of a machine off the link', () => {
    const html = render(subscription, false)
    expect(html).toContain('account-row__menu-off')
    expect(html).toContain('account-row__meters')
  })

  it.each([
    ['a folder signed out there', { ...subscription, signedIn: false }],
    ['a key', { key: 'router', agent: 'opencode', email: null, name: 'router', signedIn: true, limits: null, apiKey: true, paysPerToken: true,
      openCode: { authMethod: 'oauth', providers: 'openrouter' } } as MachineCardAccount],
    ['an account with no limits', { ...subscription, limits: null }],
  ])('has no head for %s', (_, account) => {
    const html = render(account)
    expect(html).toContain('role="menuitem')
    expect(html).not.toContain('account-row__menu-head')
  })
})
