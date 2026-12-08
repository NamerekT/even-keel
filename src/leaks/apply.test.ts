import { afterAll, beforeAll, expect, it } from 'vitest'
import { openDatabase, type Db } from '../storage/database.js'
import { applyLeaks, leakServers, type LeakApplyDeps } from './apply.js'
import { LeakChoices } from './choices.js'

// "Apply" of the "Connected but barely used" window (BTN-2032): only Even Keel's settings change.

let db: Db
let deps: LeakApplyDeps & { off: string[]; hidden: string[] }

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 60_000)

afterAll(async () => { await db?.close() })

const setup = async () => {
  const off: string[] = []
  let hidden = ['loop']
  deps = {
    choices: await LeakChoices.load(db),
    owners: () => ({ docs: { pkg: 'docs-pkg', server: 'docs' }, plugin_tasks_tasks: { pkg: 'tasks@even-keel', server: 'tasks' } }),
    trackerServers: () => ['tasks'],
    turnOff: (project, pkg) => { off.push(`${project}:${pkg}`) },
    hiddenSkills: () => hidden,
    hideSkills: (names) => { hidden = names; deps.hidden = names },
    now: () => new Date('2026-12-08T10:00:00.000Z'),
    off,
    hidden,
  }
}

it('turns an MCP server off through its package, hides a skill, and keeps each choice, an item turned off to count from that day', async () => {
  await setup()
  await deps.choices.choose('p1', 'mcp', 'docs', 'postpone', '2026-11-01T10:00:00.000Z')
  await applyLeaks(deps, 'p1', [
    { kind: 'mcp', name: 'docs', action: 'off' },
    { kind: 'skill', name: 'video', action: 'off' },
    { kind: 'skill', name: 'loop', action: 'off' },
    { kind: 'mcp', name: 'browser', action: 'postpone' },
    { kind: 'skill', name: 'notes', action: 'keep' },
  ])
  expect(deps.off).toEqual(['p1:docs-pkg'])
  expect(deps.hidden).toEqual(['loop', 'video'])
  const at = '2026-12-08T10:00:00.000Z'
  expect(deps.choices.of('p1')).toEqual([
    { kind: 'mcp', name: 'browser', choice: 'postpone', at },
    { kind: 'mcp', name: 'docs', choice: 'off', at },
    { kind: 'skill', name: 'loop', choice: 'off', at },
    { kind: 'skill', name: 'notes', choice: 'keep', at },
    { kind: 'skill', name: 'video', choice: 'off', at },
  ])
})

it("refuses to turn off a server no package brings or the tracker's, before changing anything", async () => {
  await setup()
  for (const name of ['plugin_tasks_tasks', 'stray']) {
    await expect(applyLeaks(deps, 'p2', [{ kind: 'skill', name: 'video', action: 'keep' }, { kind: 'mcp', name, action: 'off' }])).rejects.toThrow(/leaks.notOff|comes from no package/)
  }
  expect(deps.choices.of('p2')).toEqual([])
  expect(deps.off).toEqual([])
})

it("tells the page which servers it may turn off", async () => {
  await setup()
  expect(leakServers(deps, 'p1')).toEqual({ docs: { pkg: 'docs-pkg', tracker: false }, plugin_tasks_tasks: { pkg: 'tasks@even-keel', tracker: true } })
})
