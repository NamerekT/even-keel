import { describe, expect, it } from 'vitest'
import type { MachineSystems } from '../../src/machine/choice.js'
import { taskRun } from '../../src/sessions/runs.js'
import type { ProjectTask } from '../../src/state.js'
import { anyForAll, pickerOf, taskPlace, withMachine, withSystem } from './machineChoice.js'

const SYSTEMS: MachineSystems = { pc: 'windows', pc2: 'windows', srv: 'linux', lap: 'macos' }
const LISTED = ['pc', 'srv', 'lap']
const ticked = (choice: string[], listed = LISTED) => pickerOf(choice, listed, SYSTEMS).machines.filter((row) => row.ticked).map((row) => row.id)

describe('a picker of machines (BTN-2512)', () => {
  it('shows the systems the project has and those asked for', () => {
    expect(pickerOf([], LISTED, SYSTEMS).systems).toEqual(['windows', 'linux', 'macos'])
    expect(pickerOf([], ['srv'], SYSTEMS).systems).toEqual(['linux'])
    expect(pickerOf(['os:windows'], ['srv'], SYSTEMS).systems).toEqual(['windows', 'linux'])
  })

  it('ticks no machine for "any", and all of a system for the system', () => {
    expect(ticked([])).toEqual([])
    expect(ticked(['os:windows', 'lap'], [...LISTED, 'pc2'])).toEqual(['pc', 'lap', 'pc2'])
  })

  it('keeps a machine gone from the project while the choice has it or began with it', () => {
    expect(pickerOf(['old'], LISTED, SYSTEMS).machines.at(-1)).toEqual({ id: 'old', ticked: true })
    expect(pickerOf([], LISTED, SYSTEMS, ['old', 'os:linux']).machines.at(-1)).toEqual({ id: 'old', ticked: false })
  })

  it('names the systems no machine of the project has', () => {
    expect(pickerOf(['os:windows'], LISTED, SYSTEMS).missing).toBeNull()
    expect(pickerOf(['os:windows'], ['srv'], SYSTEMS).missing).toBe('Windows')
    expect(pickerOf(['os:windows', 'srv'], ['srv'], SYSTEMS).missing).toBeNull()
    expect(pickerOf(['old'], ['srv'], SYSTEMS).missing).toBeNull()
  })
})

describe('a press in the picker', () => {
  it('takes a system over its machines named before, and lets it go', () => {
    expect(withSystem(['pc', 'srv'], 'windows', SYSTEMS)).toEqual(['srv', 'os:windows'])
    expect(withSystem(['srv', 'os:windows'], 'windows', SYSTEMS)).toEqual(['srv'])
  })

  it('is "any" once all three systems are picked, the machines named beside them gone (BTN-2610)', () => {
    expect(withSystem(['os:windows', 'os:linux'], 'macos', SYSTEMS)).toEqual([])
    expect(withSystem(['os:windows', 'old', 'os:linux'], 'macos', SYSTEMS)).toEqual([])
    expect(withSystem(['os:windows'], 'linux', SYSTEMS)).toEqual(['os:windows', 'os:linux'])
    expect(withSystem(['os:windows'], 'linux', { pc: 'windows' })).toEqual(['os:windows', 'os:linux'])
  })

  it('reads a saved choice of all three systems as "any" (BTN-2610)', () => {
    expect(anyForAll(['os:macos', 'os:windows', 'srv', 'os:linux'])).toEqual([])
    expect(anyForAll(['os:windows', 'os:linux', 'lap'])).toEqual(['os:windows', 'os:linux', 'lap'])
  })

  it('turns a system into its other machines once one of them is unticked', () => {
    expect(withMachine(['os:windows', 'srv'], 'pc', [...LISTED, 'pc2'], SYSTEMS)).toEqual(['srv', 'pc2'])
    expect(withMachine(['os:windows'], 'pc', LISTED, SYSTEMS)).toEqual([])
  })

  it('ticks and unticks a machine by its name', () => {
    expect(withMachine(['srv'], 'pc', LISTED, SYSTEMS)).toEqual(['srv', 'pc'])
    expect(withMachine(['srv', 'pc'], 'srv', LISTED, SYSTEMS)).toEqual(['pc'])
    expect(withMachine(['os:linux'], 'pc', LISTED, SYSTEMS)).toEqual(['os:linux', 'pc'])
  })
})

describe('where a task runs', () => {
  const tasks = [{ id: 'ABC-1', component: 'App', componentMachines: ['os:windows'] }] as unknown as ProjectTask[]
  it("is its own choice, own \"any\" too, else its component's", () => {
    expect(taskPlace({ tasks, runs: {} }, 'ABC', 'ABC-1')).toEqual({ choice: ['os:windows'], from: 'App', own: false })
    expect(taskPlace({ tasks, runs: { ABC: { 'ABC-1': taskRun({ machines: [] }) } } }, 'ABC', 'ABC-1')).toEqual({ choice: [], from: null, own: true })
    expect(taskPlace({ tasks, runs: {} }, 'ABC', 'ABC-2')).toEqual({ choice: [], from: null, own: false })
  })
})
