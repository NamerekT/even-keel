// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatChoice, ChatMachines } from '../../../src/chats/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { NewChatDialog } from './NewChatDialog.js'
import { TaskRunPick } from './TaskRunPick.js'
import { useRunSaver } from './useRunSaver.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const MINI = 'machine-3'
const DESKTOP = 'machine-2'

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

/** The fake's `?chain=pins` with its state and its answer about the chats' machines in the test's hands. */
function bench() {
  const fake = createFakeSource('?chain=pins&chats=away&delay=0')
  let snapshot = fake.snapshot()
  const listeners = new Set<() => void>()
  const back = new Set<string>()
  const query = async (name: string, body: Record<string, unknown>) => {
    const answer = await fake.query(name, body)
    if (name !== 'chats/machines') return answer
    const { machines, picked } = answer as ChatMachines
    return { picked, machines: machines.map((each) => (back.has(each.id) ? { ...each, block: null, accounts: snapshot.state!.account } : each)) }
  }
  const source = {
    ...fake,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => snapshot,
    query,
  } as LiveSource
  const become = (patch: (state: EvenKeelState) => Partial<EvenKeelState>) =>
    act(async () => {
      snapshot = { ...snapshot, state: { ...snapshot.state!, ...patch(snapshot.state!) } }
      listeners.forEach((listener) => listener())
    })
  return { source, become, back, state: () => snapshot.state! }
}

async function draw(source: LiveSource, element: ReactElement): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root!.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: element }))))
  return host
}

describe("the card's machines (BTN-2424)", () => {
  const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.machine-picker__machine')]
  const Launch = ({ task }: { task: string }) => createElement(TaskRunPick, { task, launch: useRunSaver('ABC', task, () => {}) })
  const card = (source: LiveSource, task: string) => draw(source, createElement(Launch, { task }))

  it('offers a machine turned off in the project, marked "turned off" and free to tick', async () => {
    const { source } = bench()
    const host = await card(source, 'ABC-6')
    const mini = rows(host).find((row) => row.textContent!.includes('Example mini'))!
    expect(mini.querySelector('.tag')!.textContent).toBe(t.card.run.turnedOff)
    const box = mini.querySelector('input')!
    expect(box.disabled || box.matches('fieldset:disabled *')).toBe(false)
    await act(async () => box.click())
    expect(box.checked).toBe(true)
  })

  it('shows the field with a single machine turned on', async () => {
    const { source, become } = bench()
    await become(() => ({ pools: { ABC: ['machine-1'] }, projectMachines: { ABC: ['machine-1', MINI] }, runs: {} }))
    const host = await card(source, 'ABC-6')
    expect(rows(host).map((row) => row.querySelector('.tag')?.textContent ?? null)).toEqual([null, t.card.run.turnedOff])
  })

  it('keeps "not in the pool" for a pinned machine that is no longer in the project', async () => {
    const { source } = bench()
    const host = await card(source, 'ABC-9')
    expect(rows(host).find((row) => row.textContent!.includes('Old tower'))!.querySelector('.tag')!.textContent).toBe(t.card.run.offPool)
  })
})

describe('"New session" with the last machine off the link (BTN-2424)', () => {
  const choice: ChatChoice = { account: 'work', model: null, effort: null, machine: DESKTOP }
  const start = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === t.chats.dialog.start)!
  const machine = (host: HTMLElement) => host.querySelector('.new-chat__machines')!.textContent

  it('keeps it picked with its reason and starts no chat until it is back, seen by the open window', async () => {
    const { source, become, back, state } = bench()
    const host = await draw(source, createElement(NewChatDialog, { project: 'ABC', choice, onClose: () => {}, onStarted: () => {} }))
    await vi.waitFor(() => expect(machine(host)).toContain('Example desktop'))
    expect(machine(host)).toContain(t.chats.dialog.offline)
    expect(host.textContent).toContain(t.chats.dialog.away)
    expect(start(host).disabled).toBe(true)

    back.add(DESKTOP)
    const told = state().account.accounts.map((entry) => ({ key: entry.key, agent: entry.agent, email: entry.status?.email ?? null, signedIn: true }))
    await become(() => ({ machineSignIns: [{ machine: DESKTOP, name: 'Example desktop', online: true, accounts: told, login: null, missing: [] }] }))
    await vi.waitFor(() => expect(start(host).disabled).toBe(false))
    expect(machine(host)).toContain('Example desktop')
    expect(machine(host)).not.toContain(t.chats.dialog.offline)
  })
})
