// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CliCopyView } from '../../../src/agent/cli-state.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { cliText } from './cliText.js'
import { MachineCliInstall } from './MachineCliInstall.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({
  state: null as unknown as EvenKeelState,
  command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}),
}))
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const MACHINE: MachineSignIn = { machine: 'machine-1', name: 'Example box', online: true, accounts: [], login: null, missing: ['codex'] }

const copyOf = (patch: Partial<CliCopyView>): CliCopyView => ({
  version: '0.171.0', source: 'system', status: 'missing', checkedStatus: 'missing', installable: false, system: false,
  received: 0, total: 0, approximate: 180_000_000, ...patch,
})

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  live.command.mockClear()
})

async function render(copy: CliCopyView, copies?: MachineSignIn['copies'], online = true) {
  live.state = { cliCopies: { codex: copy }, config: { shared: { execution: {} } }, account: {} } as unknown as EvenKeelState
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const machine = { ...MACHINE, online, ...(copies !== undefined && { copies }) }
  await act(async () => root.render(createElement(MachineCliInstall, { machine, agent: 'codex', back: () => {} })))
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent?.includes(label))
  return { host, button }
}

const sent = () => live.command.mock.calls.map(([name]) => name)

describe("a machine's CLI step moving the hub to the checked copy (BTN-1827)", () => {
  it('asks the download first when the hub has no copy: cancelling sends nothing', async () => {
    const { button } = await render(copyOf({}))
    await act(async () => button(cliText().switch)!.click())
    expect(sent()).toEqual([])
    await act(async () => button(t.common.cancel)!.click())
    expect(sent()).toEqual([])
  })

  it("the consent's download is what moves the hub", async () => {
    const { button } = await render(copyOf({}))
    await act(async () => button(cliText().switch)!.click())
    await act(async () => button(cliText().start)!.click())
    expect(live.command.mock.calls).toEqual([['cli/download', { agent: 'codex' }]])
  })

  it('moves at once to a copy the hub already has', async () => {
    const { button } = await render(copyOf({ checkedStatus: 'ready' }))
    await act(async () => button(cliText().switch)!.click())
    expect(live.command.mock.calls).toEqual([['cli/checked', { agent: 'codex' }]])
  })

  it('offers the download while the hub is on a copy nobody consented to, instead of saying the machine fetches it', async () => {
    const { host, button } = await render(copyOf({ source: 'checked' }))
    expect(host.textContent).not.toContain(t.machinePanel.view.checkedComing(MACHINE.name))
    expect(host.textContent).toContain(t.machinePanel.view.copyWaiting(MACHINE.name))
    await act(async () => button(cliText().download(180))!.click())
    expect(live.command.mock.calls).toEqual([['cli/download', { agent: 'codex' }]])
  })

  it('says the machine fetches its own once the hub has the copy', async () => {
    const { host } = await render(copyOf({ source: 'checked', status: 'ready', checkedStatus: 'ready' }))
    expect(host.textContent).toContain(t.machinePanel.view.checkedComing(MACHINE.name))
  })
})

describe("the machine's own download of the hub's copy (BTN-2012)", () => {
  const ready = copyOf({ source: 'latest', status: 'ready', checkedStatus: 'missing', latest: '0.172.0' })

  it('waits with a moving line until the machine tells anything', async () => {
    const { host, button } = await render(ready)
    expect(host.textContent).toContain(t.machinePanel.view.latestComing(MACHINE.name))
    expect(host.querySelector('progress')).not.toBeNull()
    expect(host.textContent).toContain(cliText().preparing)
    expect(button(cliText().again)).toBeDefined()
  })

  it("shows the machine's bytes of the copy the hub runs, with no Check again", async () => {
    const { host, button } = await render(ready, { codex: { checked: { status: 'failed', received: 0, total: 0 }, latest: { status: 'downloading', received: 45_000_000, total: 180_000_000 } } })
    expect(host.textContent).toContain(cliText().size('45.0', '180.0'))
    expect(host.textContent).not.toContain(t.machinePanel.view.copyFailed(t.account.agents.codex, MACHINE.name))
    expect(button(cliText().again)).toBeUndefined()
  })

  it("shows the machine's failed download in the same window, with its download again (BTN-2015)", async () => {
    const { host, button } = await render(ready, { codex: { latest: { status: 'failed', received: 0, total: 0 } } })
    expect(host.textContent).toContain(t.machinePanel.view.copyFailed(t.account.agents.codex, MACHINE.name))
    expect(host.querySelector('progress')).toBeNull()
    expect(button(cliText().again)).toBeUndefined()
    await act(async () => button(cliText().retry)!.click())
    expect(live.command).toHaveBeenCalledWith('machines/copyAgain', { machine: MACHINE.machine, agent: 'codex' })
  })

  it('shows no moving line for a machine off the link', async () => {
    const { host } = await render(ready, undefined, false)
    expect(host.textContent).toContain(t.machinePanel.view.latestComing(MACHINE.name))
    expect(host.querySelector('progress')).toBeNull()
  })
})
