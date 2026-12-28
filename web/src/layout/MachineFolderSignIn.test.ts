// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { EvenKeelState, MachineAccount, MachineSignIn } from '../../../src/state.js'
import { notice, NoticeError } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import type { FolderWay } from '../machineSignIn.js'
import { RunningSignIn } from '../signin/RunningSignIn.js'
import { SignInDialog } from '../signin/SignInDialog.js'
import { FolderSignIn } from './MachineFolderSignIn.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
// happy-dom has no popover API: the key menu only needs it not to throw.
HTMLElement.prototype.showPopover ??= function () {}
HTMLElement.prototype.hidePopover ??= function () {}

const live = vi.hoisted(() => ({
  state: null as unknown as EvenKeelState,
  command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}),
}))
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const MACHINE = { id: 'machine-1', name: 'Example laptop', online: true }

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  live.command.mockClear()
})

async function render(element: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(element))
  return host
}

const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent?.includes(label))

async function type(value: string) {
  const input = document.querySelector<HTMLInputElement>('dialog input:not([type=radio])')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** The folder of `way` as the machine tells it, its row's end and the sign-in window it opens. */
async function row(way: FolderWay, key = 'example-api', onToken = false) {
  const folder: MachineAccount = {
    key, agent: 'codex', email: way === 'subscription' ? 'john.doe@example.com' : null, signedIn: false,
    ...(way === 'key' && { paysPerToken: true as const }),
    ...(way === 'token' && { longToken: onToken ? true as const : undefined }),
  }
  live.state = {
    account: { accounts: [], login: null },
    machineSignIns: [{ machine: MACHINE.id, name: MACHINE.name, online: true, accounts: [folder], login: null, missing: [] }],
  } as unknown as EvenKeelState
  const end = createElement(FolderSignIn, { machine: MACHINE, agent: 'codex', folder: key, way, busy: false, ...(onToken && { onToken }) })
  return render(createElement(MemoryRouter, null, end, createElement(SignInDialog, { state: live.state })))
}

describe("a machine's signed-out folder's sign-in (BTN-1585)", () => {
  it("gives a key's folder no browser sign-in: it says the folder runs on a key", async () => {
    const host = await row('key')
    expect(button(t.account.login)).toBeUndefined()
    expect(host.textContent).toContain(t.machinePanel.view.keyFolder)
  })

  it('takes a new long token into a folder that is on one there, and none into a folder that is not (BTN-2561)', async () => {
    await row('token', 'ci', true)
    await act(async () => button(t.account.replaceKey.longToken)!.click())
    await type('sk-ant-oat01-fake')
    await act(async () => button(t.account.replace)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/account/key', { machine: 'machine-1', account: 'ci', key: 'sk-ant-oat01-fake' })
    await act(async () => root.unmount())
    document.body.innerHTML = ''
    await row('token', 'ci')
    expect(button(t.account.replaceKey.longToken)).toBeUndefined()
  })

  it("signs a subscription's folder in on the machine by the press alone", async () => {
    await row('subscription', 'john.doe@example.com')
    await act(async () => button(t.account.login)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/login', { machine: 'machine-1', agent: 'codex', account: 'john.doe@example.com' })
  })

  it('asks the way of a folder that tells none before any sign-in; a key there can remove the folder instead', async () => {
    await row('unknown', 'spare')
    await act(async () => button(t.account.login)!.click())
    expect(live.command).not.toHaveBeenCalled()
    expect(document.querySelector('dialog')?.textContent).toContain(t.addAccount.inWindow.title('Codex', 'spare', 'Example laptop'))
    await act(async () => document.querySelectorAll<HTMLInputElement>('dialog input[type=radio]')[1]!.click())
    await act(async () => button(t.machinePanel.view.keyRemove)!.click())
    expect(document.body.textContent).toContain(t.account.removeKeyNow)
    expect(live.command).not.toHaveBeenCalled()
  })

  it("shows the machine's refusal of the removal in its window, which stays open, and not in its next opening (EKR-168)", async () => {
    const refusal = notice('account.sharedPool', { agent: 'opencode' })
    live.command.mockRejectedValueOnce(new NoticeError(refusal))
    await row('unknown', 'spare')
    await act(async () => button(t.account.login)!.click())
    await act(async () => document.querySelectorAll<HTMLInputElement>('dialog input[type=radio]')[1]!.click())
    const ask = () => act(async () => button(t.machinePanel.view.keyRemove)!.click())
    await ask()
    const confirm = () => [...document.querySelectorAll<HTMLButtonElement>('dialog button.button--danger')].find((each) => each.textContent === t.common.remove)!
    await act(async () => confirm().click())
    expect(live.command).toHaveBeenCalledWith('machines/account/remove', { machine: 'machine-1', account: 'spare' })
    expect(document.body.querySelector('dialog [role="alert"]')?.textContent).toBe(say(refusal))
    await act(async () => button(t.account.keep)!.click())
    await ask()
    expect(document.body.textContent).toContain(t.account.removeKeyNow)
    // A closed window's fading copy is inert and keeps its text; the question stands inside the sign-in window.
    expect([...document.querySelectorAll('[role="alert"]')].filter((each) => each.closest('dialog')?.hasAttribute('data-window-leaving') !== true)).toEqual([])
  })

  it("enters a key into a key's folder from its row (BTN-1684)", async () => {
    await row('key')
    await act(async () => button(t.machinePanel.view.keyEnter)!.click())
    await type('sk-example')
    expect(button(t.machinePanel.view.keyRemove)).toBeUndefined()
    await act(async () => button(t.machinePanel.view.keySave)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/key', { machine: 'machine-1', agent: 'codex', key: 'sk-example', name: '', folder: 'example-api' })
  })

  it("the window's subscription way starts the sign-in of a folder that told none", async () => {
    await row('unknown', 'spare')
    await act(async () => button(t.account.login)!.click())
    await act(async () => button(t.addAccount.way.codex.subscription.action)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/login', { machine: 'machine-1', agent: 'codex', account: 'spare' })
  })
})

describe("the window of a sign-in on a machine (BTN-1585)", () => {
  const login = (target: string | null): MachineSignIn['login'] => ({
    agent: 'codex', target, startedAt: '2026-11-25T10:00:00.000Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false,
  })
  const machine = (target: string | null, active?: string): MachineSignIn => ({
    machine: 'machine-1', name: 'Example laptop', online: true, missing: [], login: login(target), ...(active !== undefined && { active }),
    accounts: [{ key: 'work', agent: 'codex', email: 'john.doe@example.com', signedIn: false }],
  })
  const show = async (signIn: MachineSignIn, hub: AccountEntry[] = []) => {
    live.state = {
      machineSignIns: [signIn], account: { accounts: hub, login: null }, chain: { active: [], projects: {} }, config: { shared: { accounts: {} }, projects: {} },
      runs: {}, sessions: [], taskSessions: {},
    } as unknown as EvenKeelState
    await render(createElement(RunningSignIn, { state: live.state }))
    return document.querySelector('dialog')!.textContent!
  }

  it('names the agent, the provider, the folder and its e-mail, and that the chain there takes the account', async () => {
    const text = await show(machine('work', 'work'))
    expect(text).toContain(t.account.machineLogin('Codex', 'Example laptop'))
    expect(text).toContain(t.account.access.chatgpt)
    expect(text).toContain('work')
    expect(text).toContain('john.doe@example.com')
    expect(text).toContain(t.account.machineLoginUsed('Example laptop'))
  })

  it("says that no task takes a hub's account no project, run or session is on", async () => {
    const entry = { key: 'work', agent: 'codex', status: { loggedIn: true, email: 'john.doe@example.com' }, projects: [] } as unknown as AccountEntry
    expect(await show(machine('work'), [entry])).toContain(t.account.machineLoginUnused('Example laptop'))
  })

  it('says why a token goes into a new folder beside the shared one, and only then (BTN-2695)', async () => {
    const issuing = (intoShared?: true): MachineSignIn => ({
      ...machine(null), accounts: [], login: { ...login(null)!, agent: 'claude', token: { account: 'work' }, into: null, ...(intoShared && { intoShared }) },
    })
    expect(await show(issuing(true))).toContain(t.account.machineLoginNewShared)
    await act(async () => root.unmount())
    document.body.innerHTML = ''
    expect(await show(issuing())).not.toContain(t.account.machineLoginNewShared)
  })

  it('says a new account when the sign-in has no folder, and nothing of the tasks: whose it will be is not known (EKR-207)', async () => {
    const text = await show(machine(null))
    expect(text).toContain(t.account.machineLoginNewFolder)
    expect(text).not.toContain(t.account.machineLoginUnused('Example laptop'))
    expect(text).not.toContain(t.account.machineLoginUsed('Example laptop'))
  })
})
