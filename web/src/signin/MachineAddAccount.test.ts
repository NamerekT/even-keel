// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { SignInDialog } from './SignInDialog.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
// happy-dom has no popover API: the key menu only needs it not to throw.
HTMLElement.prototype.showPopover ??= function () {}
HTMLElement.prototype.hidePopover ??= function () {}

const live = vi.hoisted(() => ({
  state: {} as unknown as EvenKeelState,
  command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}),
}))
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const MACHINE: MachineSignIn = { machine: 'machine-1', name: 'Example laptop', online: true, accounts: [], login: null, missing: ['codex'] }

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  live.command.mockClear()
})

/** "Add account" on the machine's page: the window told the place alone. */
async function open(patch: Partial<EvenKeelState> = {}) {
  live.state = { account: { accounts: [], login: null }, machineSignIns: [MACHINE], ownMachine: 'hub', ...patch } as unknown as EvenKeelState
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const dialog = createElement(SignInDialog, { state: live.state })
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/machines/machine-1?signAgent=&signOn=machine-1'] }, dialog)))
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent?.includes(label))
  const card = (title: string) => [...host.querySelectorAll<HTMLLabelElement>('.account-add__way')].find((each) => each.textContent?.includes(title))
  return { host, button, card }
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('"Add account" on a machine elsewhere: the hub\'s providers and ways (BTN-1999)', () => {
  it("offers the hub's four providers, no tile of its own for a key, the one with no CLI marked", async () => {
    const { host, button } = await open()
    const titles = [...host.querySelectorAll('.add-package__kind-title')].map((each) => each.textContent)
    expect(titles).toEqual([t.account.agents.claude, t.account.agents.codex, t.account.agents.opencode, t.account.agents.copilot])
    expect(host.querySelectorAll('.add-package__kind')).toHaveLength(4)
    expect(button(t.account.agents.codex)!.textContent).toContain(t.account.cliNotFound)
  })

  it("shows Claude's cloud greyed with why, never hidden; the subscription keeps the full sign-in", async () => {
    const { button, card } = await open()
    await act(async () => button(t.account.agents.claude)!.click())
    const cloud = card(t.addAccount.way.claude.cloud.title)!
    expect(cloud.getAttribute('aria-disabled')).toBe('true')
    expect(cloud.querySelector('input')!.disabled).toBe(true)
    expect(cloud.parentElement!.textContent).toContain(t.addAccount.place.offCloud('Example laptop'))
    await act(async () => button(t.addAccount.onMachine.signIn)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/login', { machine: 'machine-1', agent: 'claude' })
  })

  it("sends OpenCode Go's key to the machine with its provider", async () => {
    const { host, button, card } = await open()
    await act(async () => button(t.account.agents.opencode)!.click())
    await act(async () => card(t.addAccount.way.opencode.go.title)!.querySelector('input')!.click())
    await type(host.querySelector<HTMLInputElement>('input[type=password], .add-package__input--mono')!, 'sk-fake-go')
    await act(async () => button(t.addAccount.way.opencode.go.action)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/key', { machine: 'machine-1', agent: 'opencode', key: 'sk-fake-go', name: '', provider: 'opencode-go' })
  })

  it('takes a key from the hub by its folder, never the key: the field shows its tail, the strip its account (EKR-155)', async () => {
    const held = { kind: 'anthropic' as const, tail: '0d9e', print: 'p1' }
    const account = { accounts: [{ key: 'team', name: 'Team key', agent: 'claude', heldKey: held }], login: null } as unknown as EvenKeelState['account']
    const { host, button, card } = await open({ account })
    await act(async () => button(t.account.agents.claude)!.click())
    await act(async () => card(t.addAccount.way.claude.apiKey.title)!.querySelector('input')!.click())
    await act(async () => button(t.machinePanel.view.keyFrom)!.click())
    await act(async () => button('Team key')!.click())
    expect(host.querySelector<HTMLInputElement>('.add-package__input--mono')!.value).toBe('••••••••••••0d9e')
    expect(host.querySelector('.field-strip')!.textContent).toContain(t.machinePanel.view.keyFromPicked(false, 'Team key', null))
    expect(host.querySelector<HTMLInputElement>('input:not(.add-package__input--mono):not([type=radio])')!.value).toBe('Team key')
    await act(async () => button(t.addAccount.way.claude.apiKey.action)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/sharedKey', { machine: 'machine-1', agent: 'claude', from: 'team', name: 'Team key' })
  })

  it("places OpenCode's free folder on the machine at once, as the hub does", async () => {
    const { button, card } = await open()
    await act(async () => button(t.account.agents.opencode)!.click())
    await act(async () => card(t.addAccount.way.opencode.free.title)!.querySelector('input')!.click())
    await act(async () => button(t.addAccount.way.opencode.free.action)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/login', { machine: 'machine-1', agent: 'opencode', method: 'none' })
  })
})
