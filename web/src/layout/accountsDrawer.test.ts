// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { LiveProvider, useLive } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { AccountsPage } from '../pages/Accounts.js'
import { FAST_MS } from '../ui/motion.js'
import { AccountBlock } from './AccountBlock.js'
import { MachineAccountsBlock } from './MachineAccounts.js'
import { MachineFilterProvider } from './MachineFilter.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} }))

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

function Where() {
  const location = useLocation()
  return createElement('output', { id: 'where' }, `${location.pathname}${location.search}`)
}

function Accounts() {
  const { state } = useLive()
  return state === null ? null : createElement(AccountsPage, { state })
}

/** The header's accounts block (and `/accounts`) of a view of the fake hub with machines elsewhere: `machine` — its `?machine=`. */
async function header(machine: string | null, hub = false, path = '/', machines = 'many'): Promise<HTMLElement> {
  const source = createFakeSource(`?machines=${machines}&delay=0`)
  const now = new Date()
  const block = () => {
    const state = source.snapshot().state!
    return hub ? createElement(AccountBlock, { account: state.account, limits: state.limits, now }) : createElement(MachineAccountsBlock, { now })
  }
  const frame = (child: () => ReactElement | null) => createElement(LiveProvider, {
    source, children: createElement(MachineFilterProvider, { children: [createElement(Where, { key: 'where' }), createElement(child, { key: 'child' })] }),
  })
  const router = createMemoryRouter([{ path: '/', element: frame(block) }, { path: '/accounts', element: frame(Accounts) }],
    { initialEntries: [machine === null ? path : `${path}?machine=${machine}`] })
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root!.render(createElement(RouterProvider, { router })))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
  return host
}

/** Presses the header's block: the narrow drawer with "+ Add account" at the left and "All accounts →" at the right. */
async function press(host: HTMLElement): Promise<HTMLElement> {
  const toggle = host.querySelector<HTMLButtonElement>('.account-block__toggle')
  expect(toggle).not.toBeNull()
  expect(toggle!.getAttribute('aria-controls')).toBe('account-panel')
  await act(async () => toggle!.click())
  expect(toggle!.getAttribute('aria-expanded')).toBe('true')
  const panel = host.querySelector<HTMLElement>('aside#account-panel.account-drawer')
  expect(panel).not.toBeNull()
  const row = [...panel!.querySelector('.accounts__add')!.children].map((each) => each.textContent)
  expect(row).toEqual(['+ Add account', 'All accounts →'])
  // The narrow drawer has no columns of the page.
  expect(panel!.querySelector('.account-blocks--page')).toBeNull()
  return panel!
}

async function allAccounts(host: HTMLElement, panel: HTMLElement): Promise<string> {
  await act(async () => panel.querySelector<HTMLAnchorElement>('a.accounts__all')!.click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, FAST_MS + 50)))
  expect(host.querySelector('#account-panel')).toBeNull()
  return host.querySelector('#where')!.textContent!
}

describe('the header\'s "Accounts" (BTN-1669)', () => {
  it('opens the narrow drawer on the hub; "All accounts" leads to the page', async () => {
    const host = await header(null, true)
    const panel = await press(host)
    expect(panel.querySelector('.ui-machine-label, .machine-label')).toBeNull()
    expect(await allAccounts(host, panel)).toBe('/accounts')
  })

  it('opens the hub\'s narrow drawer in "All machines"', async () => {
    const host = await header(null)
    const panel = await press(host)
    expect(await allAccounts(host, panel)).toBe('/accounts')
  })

  it('opens the machine\'s narrow drawer in its view, its rows not signed in there with "Sign in"', async () => {
    const host = await header('machine-1')
    const panel = await press(host)
    expect(panel.querySelector('.drawer__title')!.textContent).toContain('Example laptop')
    const away = [...panel.querySelectorAll('.account-row--away')]
    const why = away.map((row) => row.querySelector('.account-role--away')?.textContent)
    expect(why).toContain('signed in on the hub, not here')
    expect(why).toContain('not signed in')
    for (const row of away) expect([...row.querySelectorAll('button')].map((button) => button.textContent)).toContain('Sign in')
    expect(await allAccounts(host, panel)).toBe('/accounts?machine=machine-1')
  })

  it('names each row\'s folder under the account\'s name, the shared one as `~/.claude` (BTN-2588)', async () => {
    const panel = await press(await header(null, true))
    const rows = [...panel.querySelectorAll('.account-row')]
    const folders = rows.map((row) => row.querySelector('.account-folder')?.textContent)
    expect(folders).not.toContain(undefined)
    expect(folders).toContain('~/.claude')
    expect(folders).not.toContain('global')
  })

  it('names a machine\'s own folder in its view, and none for an account only the hub has (BTN-2588)', async () => {
    const panel = await press(await header('machine-1'))
    const rows = [...panel.querySelectorAll('.account-row')]
    const hubOnly = (row: Element) => row.textContent!.includes('signed in on the hub, not here')
    for (const row of rows) expect(row.querySelector('.account-folder') === null).toBe(hubOnly(row))
    const folders = rows.map((row) => row.querySelector('.account-folder')?.textContent)
    expect(folders).toContain('~/.claude')
    expect(folders).not.toContain('global')
  })
})

describe("a machine's account about to lose its sign-in, or on a working key or token (BTN-2602)", () => {
  const rowOf = (panel: HTMLElement, folder: string) =>
    [...panel.querySelectorAll('.account-row')].find((row) => row.querySelector('.account-folder')?.textContent === folder)!
  // happy-dom has no popover, which the row menu opens as.
  beforeAll(() => Object.assign(HTMLElement.prototype, { showPopover: () => {}, hidePopover: () => {} }))
  const press = async (row: Element, label: string) => {
    await act(async () => row.querySelector<HTMLButtonElement>('.account-row__button')!.click())
    const item = [...row.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((each) => each.textContent === label)
    expect(item).toBeDefined()
    await act(async () => item!.click())
  }

  it("shows the machine's own end of the sign-in with \"Renew\", which opens its sign-in window", async () => {
    const host = await header('machine-2', false, '/accounts', 'signIn&account=ending')
    const band = [...host.querySelectorAll('.account-row .account-problem')].find((each) => each.textContent!.includes('sign-in:'))!
    expect(band).toBeDefined()
    await act(async () => band.querySelector<HTMLButtonElement>('button[aria-label="Renew sign-in"]')!.click())
    expect(host.querySelector('#where')!.textContent).toContain('signOn=machine-2&signFolder=')
  })

  it.each([['build-openai', 'Replace key', 'signFolder=build-openai'], ['ci-long', 'Issue a new token', 'signFolder=ci-long&signBy=token']])
  ('replaces what %s holds from its row menu, on the machine', async (folder, label, search) => {
    const host = await header('machine-2', false, '/accounts', 'folders')
    await press(rowOf(host, folder), label)
    const where = host.querySelector('#where')!.textContent!
    expect(where).toContain('signOn=machine-2')
    for (const part of search.split('&')) expect(where).toContain(part)
  })
})

describe('a long-token folder waiting beside the shared one (BTN-2695)', () => {
  it('reads "Spare" with why in its tip, not "Not used"', async () => {
    const host = await header('machine-1', false, '/accounts', 'spare')
    const row = [...host.querySelectorAll('.account-row')].find((each) => each.querySelector('.account-folder')?.textContent === 'token')!
    const chip = row.querySelector('.account-role-chips .account-role--none')!
    expect(chip.textContent).toContain(t.account.rolesSpare)
    expect(chip.textContent).toContain(t.account.rolesSpareTip)
    expect(row.querySelector('.account-role-chips')!.textContent).not.toContain(t.account.rolesNone)
  })
})

describe('the page /accounts (BTN-1669)', () => {
  it('is a page with the full table, not a drawer', async () => {
    const host = await header(null, false, '/accounts')
    expect(host.querySelector('aside')).toBeNull()
    expect(host.querySelector('.page.accounts-page .page__title')?.textContent).toBe('Accounts')
    expect(host.querySelector('.account-blocks--page')).not.toBeNull()
  })

  it('greys "+ Add account" for a sign-in on the hub only where the hub is the one place (BTN-2599)', async () => {
    const addButton = async (query: string) => {
      const source = createFakeSource(query)
      await source.command('account/add', { agent: 'claude' })
      const host = document.body.appendChild(document.createElement('div'))
      root = createRoot(host)
      const page = createElement(LiveProvider, { source, children: createElement(MachineFilterProvider, { children: createElement(Accounts) }) })
      const router = createMemoryRouter([{ path: '/accounts', element: page }], { initialEntries: ['/accounts'] })
      await act(async () => root!.render(createElement(RouterProvider, { router })))
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
      return [...host.querySelectorAll('button')].find((button) => button.textContent === '+ Add account')!.disabled
    }
    expect(await addButton('?delay=0')).toBe(true)
    await act(async () => root?.unmount())
    expect(await addButton('?machines=many&delay=0')).toBe(false)
  })

  it('shows a machine elsewhere\'s accounts with the machine in the filter', async () => {
    const host = await header('machine-1', false, '/accounts')
    expect(host.querySelector('aside')).toBeNull()
    expect(host.querySelector('.page.accounts-page .page__title')?.textContent).toContain('Example laptop')
    expect(host.querySelector('.account-blocks--page')).not.toBeNull()
  })
})
