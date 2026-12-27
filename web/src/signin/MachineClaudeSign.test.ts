// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { MachineClaudeSign } from './MachineClaudeSign.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({ command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}) }))
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const TOKEN = 'sk-ant-oat01-fake'

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  live.command.mockClear()
})

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** The window's long-token step on a machine elsewhere. */
async function open(props: { accounts?: AccountEntry[]; folders?: MachineSignIn['accounts']; folder?: string } = {}) {
  const { accounts = [], folders = [], folder } = props
  const machine: MachineSignIn = { machine: 'machine-1', name: 'Example laptop', online: true, accounts: folders, login: null, missing: [] }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(MachineClaudeSign, { machine, accounts, busy: false, failure: null, onFull: () => {}, onAdded: () => {}, ...(folder !== undefined && { folder }) })))
  await act(async () => [...host.querySelectorAll<HTMLInputElement>('input[type=radio]')].find((each) => each.value === 'token')!.click())
  const field = (label: string) => [...host.querySelectorAll('label')].find((each) => each.textContent === label)
  const inputOf = (label: string) => document.getElementById(field(label)!.htmlFor) as HTMLInputElement
  const submit = () => act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === t.account.machineTokenAdd)!.click())
  return { host, field, inputOf, submit }
}

describe('a long token pasted for a machine elsewhere (BTN-2561)', () => {
  it('is added with no hub Claude subscription: the account is named by hand and tied to none', async () => {
    const { inputOf, submit } = await open()
    await type(inputOf(t.addAccount.name), 'CI')
    await type(inputOf(t.account.newKey.longToken), TOKEN)
    await submit()
    expect(live.command).toHaveBeenCalledWith('machines/token', { machine: 'machine-1', token: TOKEN, name: 'CI' })
  })

  it("is of the machine folder's account the sign-in is for, with no name to ask", async () => {
    const { host, field, inputOf, submit } = await open({ folder: 'ann', folders: [{ key: 'ann', agent: 'claude', email: 'ann.lee@example.com', signedIn: false }] })
    expect(host.textContent).toContain('ann.lee@example.com')
    expect(field(t.addAccount.name)).toBeUndefined()
    await type(inputOf(t.account.newKey.longToken), TOKEN)
    await submit()
    expect(live.command).toHaveBeenCalledWith('machines/token', { machine: 'machine-1', token: TOKEN, folder: 'ann' })
  })
})
