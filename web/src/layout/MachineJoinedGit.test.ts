// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState, MachineAbout, MachineView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { AddMachineDialog } from './AddMachineDialog.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
HTMLElement.prototype.showPopover ??= function () {}
HTMLElement.prototype.hidePopover ??= function () {}

const live = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    machines: [] as unknown[],
    listeners,
    state: null as unknown,
    read: vi.fn(async () => live.machines),
    onMachines: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
    command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}),
  }
})
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const machine = (about: Partial<MachineAbout>, online = true): MachineView =>
  ({
    id: 'machine-1',
    name: 'Example laptop',
    online,
    projects: [],
    joinedAt: 1,
    revokedAt: null,
    about: { os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: false, gitEmail: 'john.doe@example.com', root: '/home/example', ...about },
  }) as unknown as MachineView

let root: Root
const add = () => document.querySelector('dialog.add-machine')
const identity = () => document.querySelector<HTMLDialogElement>('dialog.add-package--narrow:not([data-window-leaving])')
const gitRow = () => [...document.querySelectorAll('.add-machine__row')].find((row) => row.textContent?.startsWith('git') || row.textContent?.includes(t.machines.gitMissing))!
const button = () => [...gitRow().querySelectorAll('button')].find((each) => each.textContent === t.machinePage.gitSet)

async function show(joined: MachineView) {
  live.machines = [joined]
  live.state = { account: { accounts: [] }, projects: [], projectKeys: {}, projectLabels: {}, config: { projects: {} }, updates: {}, git: { version: '2.47.0', name: 'Jane Roe', email: 'jane.roe@example.com' } } as unknown as EvenKeelState
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/?addMachine=machine-1'], children: createElement(AddMachineDialog, { state: live.state as EvenKeelState }) })))
}

beforeEach(() => live.command.mockReset())
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

describe("git's name and e-mail set from the joined machine's git row (BTN-2645)", () => {
  it('puts the button under what is missing and what follows from it', async () => {
    await show(machine({}))
    const lines = [...gitRow().querySelector('.add-machine__lines')!.children].map((each) => each.textContent)
    expect(lines).toEqual([`git 2.47.0: ${t.machines.gitNoName}`, t.machines.gitNoUserEffect, t.machinePage.gitSet])
  })

  it('closes only the name window on Escape', async () => {
    await show(machine({}))
    await act(async () => button()!.click())
    expect(identity()).not.toBeNull()

    await act(async () => void identity()!.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(identity()).toBeNull()
    expect(add()).not.toBeNull()
  })

  it('saves to that machine and turns the row green, the adding window kept', async () => {
    await show(machine({}))
    live.command.mockImplementation(async (name) => {
      if (name !== 'machines/gitIdentity') return
      live.machines = [machine({ gitUser: true, gitName: 'Jane Roe' })]
      live.listeners.forEach((listener) => listener())
    })
    await act(async () => button()!.click())
    await act(async () => identity()!.querySelector<HTMLButtonElement>('button[type=submit]')!.click())

    expect(live.command).toHaveBeenCalledWith('machines/gitIdentity', { machine: 'machine-1', name: 'Jane Roe', email: 'john.doe@example.com' })
    expect(identity()).toBeNull()
    expect(add()).not.toBeNull()
    expect(gitRow().querySelector('.add-machine__mark--ok')).not.toBeNull()
    expect(button()).toBeUndefined()
  })

  it('greys the button of a machine off the link, saying why', async () => {
    await show(machine({}, false))
    expect(button()!.getAttribute('aria-disabled')).toBe('true')
    expect(gitRow().textContent).toContain(t.machines.gitOfflineTip('Example laptop'))

    await act(async () => button()!.click())
    expect(identity()).toBeNull()
  })

  it('offers nothing where no git is found: there is nowhere to write a name', async () => {
    await show(machine({ git: null }))
    expect(button()).toBeUndefined()
  })
})
