import { describe, expect, it } from 'vitest'
import { notice, type Notice } from '../notice/notice.js'
import { fakeMachines, setup, task } from './dispatcher.fixture.js'

const absent = notice('machines.accountAbsent', { account: 'john@example.com', machine: '', name: '' })

/** A launch check that finds the project's account only on `pc`; `asked` records each machine the chain names. */
function onlyOnPc() {
  const asked: Array<[string | undefined, string | undefined]> = []
  const blocked = (_project: string, id?: string, machine?: string): Notice | undefined => {
    asked.push([id, machine])
    return id === undefined || machine === 'pc' ? undefined : absent
  }
  return { asked, blocked }
}

describe("the launch check of a task not bound to a machine yet (BTN-1986)", () => {
  it("starts a chain whose task goes to a machine elsewhere with the account, asking that machine and not the hub's", async () => {
    const { machines, bound } = fakeMachines({ hub: 1, pc: 1 }, { runs: (_project, _task, machine) => machine === 'pc' })
    const { asked, blocked } = onlyOnPc()
    const run = setup({ machines, blocked })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1'])
    expect(bound).toEqual({ 'ABC-1': 'pc' })
    expect(asked.filter(([id]) => id !== undefined).every(([, machine]) => machine === 'pc')).toBe(true)
  })

  it("checks the task the lane's machine takes, not the one first by the list that goes elsewhere", async () => {
    // ABC-1 runs only on the hub, whose one place another project holds: the lane on pc takes ABC-2.
    const { machines } = fakeMachines({ hub: 0, pc: 1 }, { runs: (_project, id, machine) => id !== 'ABC-1' || machine === 'hub' })
    const asked: Array<[string | undefined, string | undefined]> = []
    const blocked = (_project: string, id?: string, machine?: string): Notice | undefined => {
      asked.push([id, machine])
      return id === 'ABC-1' ? absent : undefined
    }
    const run = setup({ machines, blocked })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-2'])
    expect(asked).not.toContainEqual(['ABC-1', 'pc'])
  })

  it('starts paused on the block of the machine the lane goes to when the account is on none', async () => {
    const { machines } = fakeMachines({ hub: 0, pc: 1 })
    const asked: Array<[string | undefined, string | undefined]> = []
    const blocked = (_project: string, id?: string, machine?: string): Notice | undefined => {
      asked.push([id, machine])
      return id === undefined ? undefined : notice('machines.accountAbsent', { account: 'john@example.com', machine: machine ?? '', name: '' })
    }
    const run = setup({ machines, blocked })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(run.dispatcher.state.active).toMatchObject([{ paused: true, error: { code: 'machines.accountAbsent', params: { machine: 'pc' } } }])
    expect(run.launched).toEqual([])
  })
})
