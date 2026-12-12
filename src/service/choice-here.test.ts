import { describe, expect, it } from 'vitest'
import { parseConfig } from '../config.js'
import { folderHere, type FolderHere } from '../machine/account-here.js'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import { wireChoiceFor, wirePlanFor, type ChoiceContext } from './accounts.js'

/** A machine whose folders are `here`; `folderOf` maps the hub's folder to one of them, null — none of that account. */
function machine(folderOf: (key: string) => string | null, here: Record<string, string>, run?: TaskRun): ChoiceContext {
  const config = parseConfig({ projects: [], accounts: { claude: 'main', codex: 'codex' } })
  return {
    homes: { find: (key: string) => (here[key] === undefined ? undefined : { key, agent: here[key] }) } as unknown as ChoiceContext['homes'],
    hasAccount: (provider, key) => here[key] === provider,
    projectOf: () => undefined,
    configStore: { current: config },
    runOfTask: () => run,
    demo: { owns: () => false },
    folderOf,
  }
}

describe('the launch choice on a machine (BTN-1311)', () => {
  it('runs on the machine\'s folder of the hub\'s account, under whatever name it has here', () => {
    const choiceFor = wireChoiceFor(machine((key) => (key === 'main' ? 'token' : key), { token: 'claude' }))
    expect(choiceFor(undefined)).toMatchObject({ provider: 'claude', account: 'token' })
    expect(choiceFor(undefined).absent).toBeUndefined()
  })

  it('names the hub\'s folder as absent and no folder here when the machine has none of its account', () => {
    const choiceFor = wireChoiceFor(machine(() => null, { main: 'claude' }))
    expect(choiceFor(undefined)).toMatchObject({ provider: 'claude', account: '', absent: 'main' })
  })

  it('names the hub\'s folder as absent when the brief tells nothing of it and no folder of its name is here (BTN-1512)', () => {
    const folders: FolderHere[] = [{ key: 'jane', agent: 'claude', signed: 'account-2', email: 'jane.doe@example.com' }]
    const choiceFor = wireChoiceFor(machine((key) => folderHere(undefined, key, folders), { jane: 'claude' }))
    expect(choiceFor(undefined)).toMatchObject({ provider: 'claude', account: '', absent: 'main' })
  })

  it('keeps a task\'s own run on its agent instead of falling back when the machine lacks that account', () => {
    const run = taskRun({ provider: 'codex', account: { provider: 'codex', key: 'codex' } })
    const ctx = machine((key) => (key === 'codex' ? null : key), { main: 'claude' }, run)
    expect(wireChoiceFor(ctx)(undefined, 'A-1')).toMatchObject({ provider: 'codex', account: '', absent: 'codex' })
    const plan = wirePlanFor({ ...ctx, unattended: () => false, promptLanguage: () => 'en' })('A-1', 'Go')
    expect(plan).toMatchObject({ provider: 'codex', absent: 'codex' })
  })

  it("takes the account of the machine's levels, the task's own over them, never another one (BTN-2106)", () => {
    const here = { main: 'claude', second: 'claude' }
    const levels = { machine: { profile: null, account: { provider: 'claude', key: 'second' } }, project: { profile: null, account: { provider: 'codex', key: 'codex' } } }
    const on = (project: string | undefined, run?: TaskRun) => {
      const ctx = { ...machine((key) => (key === 'codex' ? null : key), here, run), levelsOf: (each: string | undefined) => (each === undefined ? { machine: levels.machine } : levels) }
      return wireChoiceFor(ctx)(project, 'A-1')
    }
    expect(on(undefined)).toMatchObject({ provider: 'claude', account: 'second' })
    expect(on('P')).toMatchObject({ provider: 'codex', account: '', absent: 'codex' })
    expect(on('P', taskRun({ account: { provider: 'claude', key: 'main' } }))).toMatchObject({ provider: 'claude', account: 'main' })
  })

  it('looks each hub folder up once in a pass, however many tasks it chooses for (BTN-1317)', () => {
    const asked: string[] = []
    const choiceFor = wireChoiceFor(machine((key) => (asked.push(key), key), { main: 'claude', codex: 'codex' }))
    choiceFor.pass(() => {
      for (let task = 0; task < 50; task += 1) choiceFor('P', `A-${task}`)
      choiceFor('P')
    })
    expect(asked).toEqual(['main'])
    choiceFor('P', 'A-1')
    expect(asked).toHaveLength(2)
  })
})
