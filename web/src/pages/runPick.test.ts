import { describe, expect, it } from 'vitest'
import { taskRun } from '../../../src/sessions/runs.js'
import { machinesPick, ownLaunch, runChange, runDraftOf, withLaunch, withPicks } from './runPick.js'

const work = { provider: 'claude', key: 'work' }

describe("the draft of the card's launch", () => {
  it('starts from the run, and from the project for a task without one', () => {
    const run = taskRun({ profile: 'deep', account: work })
    expect(runDraftOf(run)).toBe(run)
    expect(runDraftOf(undefined)).toEqual(taskRun({}))
    expect(runDraftOf(null)).toEqual(taskRun({}))
  })

  it('takes a profile with its account in place of the own fields, and own fields in place of a profile', () => {
    const own = { provider: 'codex', model: null, effort: 'high', window: null, prompt: null }
    const draft = taskRun({ ...own, machines: ['pc'] })
    expect(withLaunch(draft, { profile: 'deep', account: work })).toEqual(taskRun({ profile: 'deep', account: work, machines: ['pc'] }))
    expect(withLaunch(taskRun({ profile: 'deep', account: work }), { profile: null, account: null, fields: own })).toEqual(taskRun(own))
  })
})

describe('the run a draft asks for', () => {
  it('is nothing when the task has it already', () => {
    expect(runChange(undefined, taskRun({}))).toBeNull()
    expect(runChange(taskRun({ profile: 'deep', account: work }), taskRun({ profile: 'deep', account: { ...work } }))).toBeNull()
  })

  it('is the whole run otherwise, an empty one back to the project', () => {
    const draft = taskRun({ profile: 'deep' })
    expect(runChange(undefined, draft)).toBe(draft)
    expect(runChange(draft, taskRun({}))).toEqual(taskRun({}))
  })
})

describe('the machines of a draft (BTN-1623)', () => {
  const deep = taskRun({ profile: 'deep', machines: ['pc'] })

  it('are kept until picked, "any" on purpose too, and go with a pick of none of its own (BTN-2512)', () => {
    expect(withPicks(deep, { launch: { profile: 'quick', account: null } })).toEqual(taskRun({ profile: 'quick', machines: ['pc'] }))
    expect(withPicks(deep, { machines: ['os:windows'] })).toEqual(taskRun({ profile: 'deep', machines: ['os:windows'] }))
    expect(withPicks(deep, { machines: [] }).machines).toEqual([])
    expect(withPicks(deep, { machines: null })).not.toHaveProperty('machines')
  })

  it('picked the same as inherited are no choice of its own', () => {
    expect(machinesPick(['srv', 'pc'], ['pc', 'srv'])).toBeNull()
    expect(machinesPick([], [])).toBeNull()
    expect(machinesPick([], ['os:windows'])).toEqual([])
  })

  it("do not make the launch the task's own", () => {
    expect(ownLaunch(taskRun({ machines: ['pc'] }))).toBe(false)
    expect(ownLaunch(taskRun({ machines: [] }))).toBe(false)
    expect(ownLaunch(deep)).toBe(true)
  })

  it('asks for nothing when they are the same in another order', () => {
    expect(runChange(taskRun({ machines: ['pc', 'srv'] }), taskRun({ machines: ['srv', 'pc'] }))).toBeNull()
    expect(runChange(taskRun({ machines: ['pc'] }), taskRun({}))).toEqual(taskRun({}))
  })
})
