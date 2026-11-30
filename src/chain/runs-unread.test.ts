import { describe, expect, it } from 'vitest'
import { notice, type Notice } from '../notice/notice.js'
import { setup, task } from './dispatcher.fixture.js'

const absent = notice('machines.accountAbsent', { account: 'john@example.com', machine: 'machine-2', name: 'machine-2' })

/** The machine's answer for the task's account, as the hub's `blocked` gives it: without a task, only the project's blocks. */
const options = (taskBlock?: Notice) => ({
  runsUnread: new Set(['ABC-1']),
  taskBlock,
  blocked: (_project: string, id?: string): Notice | undefined => (id === undefined ? undefined : current.taskBlock),
})
let current: ReturnType<typeof options>

describe("a task's run the machine has not read yet (BTN-1914)", () => {
  it('starts and waits without a pause while the machine reads an older run, then launches on the run it reads', async () => {
    // The project's account is absent on the machine; the task's own run, not read there yet, needs none of it.
    current = options(absent)
    const { dispatcher, launched, log } = setup(current)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ project: 'ABC', paused: false, error: null })

    dispatcher.check()
    await dispatcher.idle()
    expect(log.filter((line) => line.includes("waits for its machine to read the task's run"))).toHaveLength(1)

    current.runsUnread.delete('ABC-1')
    current.taskBlock = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('pauses on an absent account once the machine has read the run', async () => {
    current = options(absent)
    const { dispatcher, launched } = setup(current)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(dispatcher.state.active[0]?.paused).toBe(false)

    current.runsUnread.delete('ABC-1')
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: { code: 'machines.accountAbsent' } })
  })
})
