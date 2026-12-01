import { describe, expect, it } from 'vitest'
import type { CliCopyView } from '../../../src/agent/cli-state.js'
import { cliOfferOf, type CliHere } from './cliOfferOf.js'

const copy = (over: Partial<CliCopyView> = {}): CliCopyView => ({
  version: '1.2.3', source: 'system', status: 'missing', checkedStatus: 'missing', latest: null, installable: false,
  system: false, received: 0, total: 0, approximate: 180_000_000, ...over,
})

const hub = (view: CliCopyView, runs?: string): CliHere => ({ missing: !view.system, installable: view.installable, ...(runs !== undefined && { runs }) })
const machine = (runs?: string): CliHere => ({ missing: true, installable: runs !== undefined, ...(runs !== undefined && { runs }), machine: 'machine-1' })
const offer = (view: CliCopyView | undefined, here: CliHere) => cliOfferOf(view, here, { systemAllowed: true })

describe('cliOfferOf', () => {
  it('offers the hub and a machine in a container the same buttons: the latest, then the checked copy, primary at the right', () => {
    const view = copy()
    const onHub = offer(view, hub(view))
    const onMachine = offer(view, machine())
    expect(onHub?.actions).toEqual(['latest', 'checked'])
    expect(onMachine?.actions).toEqual(onHub?.actions)
    expect(onHub?.primary).toBe('checked')
    expect(onMachine?.primary).toBe('checked')
    expect(onMachine?.install).toBe('none')
  })

  it('offers no latest where the platform has no such copy', () => {
    const view = copy({ latest: undefined })
    expect(offer(view, machine())?.actions).toEqual(['checked'])
  })

  it('offers a machine outside a container its own install command, as the hub where it can install', () => {
    const view = copy({ installable: true })
    const onHub = offer(view, hub(view, 'npm i -g hub-cli'))
    const onMachine = offer(view, machine('npm i -g machine-cli'))
    expect(onMachine?.actions).toEqual(['checked', 'again', 'install'])
    expect(onMachine?.actions).toEqual(onHub?.actions)
    expect(onMachine?.primary).toBe('install')
    expect(onMachine?.install).toBe('command')
  })

  it('offers a machine the hub’s download while the hub waits for a copy without consent (BTN-1827)', () => {
    const view = copy({ source: 'checked', system: true })
    const onMachine = offer(view, machine())
    expect(onMachine?.state).toBe('offer')
    expect(onMachine?.problem).toBe('missing')
    expect(onMachine?.actions).toEqual(['download'])
    expect(offer(view, hub(view))?.actions).toEqual(['download', 'system'])
  })

  it('tells a machine the hub’s copy comes by itself once the hub has it or fetches it', () => {
    for (const status of ['ready', 'downloading'] as const) {
      const onMachine = offer(copy({ source: 'latest', status }), machine())
      expect(onMachine?.state).toBe('coming')
      expect(onMachine?.actions).toEqual(['again'])
    }
  })

  it('shows the hub its download, and offers nothing once its CLI runs', () => {
    expect(offer(copy({ source: 'checked', status: 'downloading' }), hub(copy()))?.state).toBe('progress')
    const ready = copy({ source: 'checked', status: 'ready' })
    expect(offer(ready, hub(ready))).toBeNull()
    const yours = copy({ system: true })
    expect(offer(yours, hub(yours))).toBeNull()
  })

  it('retries a failed download in either place', () => {
    const view = copy({ source: 'checked', status: 'failed' })
    expect(offer(view, hub(view))?.actions).toEqual(['retry'])
    expect(offer(view, machine())?.actions).toEqual(['retry'])
    expect(offer(view, hub(view))?.problem).toBe('failed')
  })

  it('keeps the installed CLI shut where the mode runs only on a copy', () => {
    const view = copy({ source: 'checked', system: true })
    expect(cliOfferOf(view, hub(view), { systemAllowed: false })?.actions).toEqual(['download'])
  })

  it('offers a machine only the install of an agent Even Keel has no copy of, and the hub nothing', () => {
    expect(offer(undefined, machine('npm i -g machine-cli'))?.actions).toEqual(['again', 'install'])
    expect(offer(undefined, machine())?.actions).toEqual([])
    expect(offer(undefined, { missing: true, installable: true })).toBeNull()
  })

  it('makes the download primary only where asked', () => {
    const view = copy({ source: 'checked' })
    expect(offer(view, hub(view))?.primary).toBeNull()
    expect(cliOfferOf(view, hub(view), { systemAllowed: true, emphasis: true })?.primary).toBe('download')
    const withYours = copy({ source: 'checked', system: true })
    expect(cliOfferOf(withYours, hub(withYours), { systemAllowed: true, emphasis: true })?.actions).toEqual(['system', 'download'])
  })
})
