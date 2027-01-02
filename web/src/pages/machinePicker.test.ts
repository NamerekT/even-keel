// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { taskRun } from '../../../src/sessions/runs.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { fakeComponentMachines } from '../live/fakeComponents.js'
import { chainBlocks } from '../state.js'
import { ComponentList } from './ComponentList.js'
import type { PanelFields } from './projectSettingsFields.js'
import { RUN_SETTLE_MS } from './runSaver.js'
import { TaskRunPick } from './TaskRunPick.js'
import { useRunSaver } from './useRunSaver.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | undefined
beforeEach(() => void vi.useFakeTimers())
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const words = t.machines.choice
// The switch above the components' list: all the list reads of the window's fields.
const fields = { marks: { box: () => undefined, note: () => null }, notes: () => null, on: () => true, edit: () => {} } as unknown as PanelFields
const Launch = ({ task }: { task: string }) => createElement(TaskRunPick, { task, launch: useRunSaver('ABC', task, () => {}) })

/** The fake of `?chain=<mode>` with the card's "Launch" of a task or the "Components" tab drawn on it. */
async function bench(mode: string) {
  const fake = createFakeSource(`?chain=${mode}&tracker=builtin&delay=0`)
  const query = vi.fn(fake.query)
  const source = { ...fake, query } as LiveSource
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const draw = async (what: ReturnType<typeof createElement>) => {
    await act(async () => root!.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: what }))))
    await pass(50)
  }
  const state = () => source.snapshot().state!
  const press = (name: string, within: ParentNode = document.body) =>
    act(async () => [...within.querySelectorAll('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name)!.click())
  const rows = () => [...document.querySelectorAll<HTMLElement>('.machine-picker__machine')]
  const tick = (name: string) => act(async () => rows().find((row) => row.textContent!.includes(name))!.querySelector('input')!.click())
  return {
    host, query, state, pass, press, tick, rows,
    card: (task: string) => draw(createElement(Launch, { key: task, task })),
    list: () => draw(createElement(ComponentList, { project: 'ABC', fields })),
    ticked: () => rows().filter((row) => row.querySelector('input')!.checked).map((row) => row.querySelector('.machine-picker__name')!.textContent),
    on: () => [...document.querySelectorAll('.machine-picker__system--on')].map((each) => each.textContent),
    buttons: () => [...document.querySelectorAll('.machine-picker__system')].map((each) => each.textContent),
    /** A task of the component that waits in the chain, with no choice and no session of its own. */
    free: (component: string) => state().chain.projects.ABC!.order.find((id) => state().tasks.find((task) => task.id === id)?.component === component && state().runs.ABC?.[id]?.machines === undefined && (state().taskSessions[id] ?? []).length === 0)!,
  }
}

describe('the machines on the card (BTN-2512)', () => {
  it("shows its component's, says whose they are, and a press makes them the task's own", async () => {
    const { card, free, ticked, on, host, press, tick, pass, state } = await bench('systems')
    const task = free('Server')
    await card(task)
    expect(host.textContent).toContain(words.from('Server'))
    expect(on()).toEqual(['Windows'])
    expect(ticked()).toEqual(['Workstation'])

    await tick('home-server')
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC![task]!.machines).toEqual(['os:windows', 'srv'])
    expect(host.textContent).not.toContain(words.from('Server'))

    await press(words.toComponent('Server'))
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC?.[task]?.machines).toBeUndefined()
    expect(host.textContent).toContain(words.from('Server'))
  })

  it('keeps "any" of the task\'s own over its component, and drops it where nothing is inherited', async () => {
    const { card, free, press, pass, state, on } = await bench('systems')
    const placed = free('Server')
    await card(placed)
    await press(words.any)
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC![placed]!.machines).toEqual([])
    expect(on()).toEqual([words.any])

    const bare = free('Tracker')
    await card(bare)
    await press('Linux')
    await press(words.any)
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC?.[bare]?.machines).toBeUndefined()
  })

  it('turns all three systems into "any" of the task\'s own, over its component (BTN-2610)', async () => {
    const { card, free, tick, press, pass, state, on, ticked } = await bench('systems')
    const task = free('Server')
    await card(task)
    await tick('home-server')
    await press('Linux')
    await press('macOS')
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC![task]!.machines).toEqual([])
    expect(on()).toEqual([words.any])
    expect(ticked()).toEqual([])
  })

  it('shows a saved choice of all three systems as "any" (BTN-2610)', async () => {
    const { card, free, on, ticked, state } = await bench('systems')
    const task = free('Tracker')
    state().runs = { ...state().runs, ABC: { ...state().runs.ABC, [task]: taskRun({ machines: ['os:windows', 'os:linux', 'os:macos'] }) } }
    await card(task)
    expect(on()).toEqual([words.any])
    expect(ticked()).toEqual([])
  })

  it('offers all three systems, one no machine of the project has too (BTN-2694)', async () => {
    const { card, free, buttons, press, pass, state, host } = await bench('systemsNoMac')
    const task = free('Tracker')
    await card(task)
    expect(buttons()).toEqual([words.any, 'Windows', 'Linux', 'macOS'])

    await press('macOS')
    await pass(RUN_SETTLE_MS)
    expect(state().runs.ABC![task]!.machines).toEqual(['os:macos'])
    expect(host.querySelector('.machine-picker__missing')!.textContent).toBe(words.missing('macOS'))
  })

  it('shows five machines and the ticked ones, and keeps a shown one after it is unticked', async () => {
    const { card, free, rows, press, tick } = await bench('systemsMany')
    await card(free('Tracker'))
    expect(rows()).toHaveLength(5)
    await press(words.more(7))
    await tick('build-node-9')
    await tick('build-node-9')
    expect(rows()).toHaveLength(12)
  })

  it('says that no machine of the project has the system, and hides the field where there is one machine', async () => {
    const { card, free, host } = await bench('systemsNoWindows')
    await card(free('Server'))
    expect(host.querySelector('.machine-picker__missing')!.textContent).toBe(words.missing('Windows'))
    await act(async () => root!.unmount())
    const one = await bench('systemsOne')
    await one.card('ABC-6')
    expect(one.host.querySelector('.machine-picker')).toBeNull()
  })
})

describe("the machines of a chain's row", () => {
  it("are its component's until it has a choice of its own", async () => {
    const { state, free } = await bench('systems')
    const blocks = chainBlocks(state(), 'ABC')
    const block = blocks.find((each) => each.id === free('Server'))
    expect(block).toMatchObject({ pinned: true, pinnedBy: 'Server', machines: [{ id: 'os:windows', system: 'windows' }] })
    expect(blocks.find((each) => each.id === 'ABC-9')?.pinned).toBeUndefined()
  })

  it('wait by the system alone where the project has no machine of it', async () => {
    const { state, free } = await bench('systemsNoWindows')
    expect(chainBlocks(state(), 'ABC').find((each) => each.id === free('Server'))?.pinWait).toEqual({ why: 'none', machines: ['Windows'] })
  })
})

describe('the machines of a component', () => {
  const column = (host: HTMLElement) => [...host.querySelectorAll('.component-list tbody .component-list__machines')].map((each) => each.textContent)

  it('stand in the list, and saving others says what follows and sends them', async () => {
    const { list, host, press, pass, query, state } = await bench('systems')
    await list()
    expect(column(host).some((text) => text!.includes(words.anySystem('Windows')))).toBe(true)
    await press(t.components.edit('Server'))
    expect(document.querySelector('.component-dialog__follow')).toBeNull()
    await press('Linux', document.querySelector('dialog')!)
    expect(document.querySelector('.component-dialog__follow')!.textContent).toMatch(/\d/)
    await press(t.components.save)
    await pass(50)
    const sent = query.mock.calls.find(([name]) => name === 'builtin/component')![1] as { machines: string[] }
    expect(sent.machines).toEqual(['os:windows', 'os:linux'])
    expect(state().tasks.find((task) => task.component === 'Server')!.componentMachines).toEqual(['os:windows', 'os:linux'])
  })

  it('offer all three systems in the window, new or not, with one machine or none of a system (BTN-2610)', async () => {
    const { list, press, buttons } = await bench('systemsOne')
    await list()
    await press(t.components.add)
    expect(buttons()).toEqual([words.any, 'Windows', 'Linux', 'macOS'])
    await act(async () => root!.unmount())

    const other = await bench('systemsNoWindows')
    await other.list()
    await other.press(t.components.edit('UI'))
    expect(other.buttons()).toEqual([words.any, 'Windows', 'Linux', 'macOS'])
  })

  it('show a saved choice of all three systems as "any" in the list and its window (BTN-2610)', async () => {
    const { list, press, on, host, state } = await bench('systems')
    fakeComponentMachines(state(), 'ABC', { Server: { machines: ['os:windows', 'os:linux', 'os:macos'] } })
    await list()
    const row = [...host.querySelectorAll<HTMLElement>('.component-list tbody tr')].find((each) => each.querySelector('button')?.getAttribute('aria-label') === t.components.edit('Server'))!
    expect(row.querySelector('.component-list__machines')!.textContent).toBe(words.any)
    await press(t.components.edit('Server'))
    expect(on()).toEqual([words.any])
  })

  it('has no column in a project with one machine', async () => {
    const { list, host } = await bench('systemsOne')
    await list()
    expect(host.querySelectorAll('.component-list tbody tr').length).toBeGreaterThan(0)
    expect(column(host)).toEqual([])
  })
})
