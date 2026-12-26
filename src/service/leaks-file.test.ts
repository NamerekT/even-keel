import { expect, it } from 'vitest'
import type { LeakFile, LeakGrowth } from '../leaks/file-model.js'
import type { MachineLeaks } from '../machine/services.js'
import { DEFAULT_LEAK_NORMS } from '../stats/leaks.js'
import { leaksFile, leaksGrowth, type LeaksFileDeps, type LeaksFileQuery } from './leaks-file.js'

// BTN-2523: the hub asks the machine that has a finding's file for it.

const text = (name: string): LeakFile => ({ state: 'ok', look: 'code', name, bytes: 1, lines: 900, measure: 'lines', pieces: null, text: 'a', from: 1, whole: true })
const machine = (over: Partial<MachineLeaks>): MachineLeaks => ({ here: async () => null, file: async () => null, growth: async () => null, ...over })
const query: LeaksFileQuery = { project: 'id-abc', machine: null, ask: { kind: 'code', path: 'src/a.ts' } }

function deps(machines: Record<string, MachineLeaks | undefined>, over: Partial<LeaksFileDeps> = {}): LeaksFileDeps {
  return {
    machines: () => Object.entries(machines).map(([id, leaks]) => ({ machine: id, leaks })),
    norms: (project) => (project === 'id-abc' ? { ...DEFAULT_LEAK_NORMS, fileLines: 400 } : null),
    machineName: async (id) => `Machine ${id}`,
    prefixes: () => ['ABC'],
    titles: async () => new Map(),
    log: () => {},
    waitMs: 20,
    ...over,
  }
}

it('takes the file from the first machine that has it, past one without the folder and one off the link', async () => {
  const seen: unknown[] = []
  const pool = { hub: machine({}), away: undefined, pc: machine({ file: async (...args) => (seen.push(args), text('pc')) }), laptop: machine({ file: async () => text('laptop') }) }
  expect(await leaksFile(deps(pool), query, 214)).toMatchObject({ name: 'pc' })
  expect(seen).toEqual([['id-abc', query.ask, 214, 400]])
  expect(await leaksFile(deps(pool), { ...query, machine: 'laptop' }, 1)).toMatchObject({ name: 'laptop' })
})

it('names the machine that did not answer when no other has the file', async () => {
  const silent = { code: 'leaks.fileSilent', params: { machine: 'Machine pc' } }
  const late = machine({ file: () => new Promise(() => {}) })
  await expect(leaksFile(deps({ hub: machine({}), pc: late }), query, 1)).rejects.toMatchObject({ notice: silent })
  await expect(leaksFile(deps({ hub: machine({ file: async () => text('hub') }), pc: undefined }), { ...query, machine: 'pc' }, 1)).rejects.toMatchObject({ notice: silent })
})

it('says the file is gone when every machine answered without it, and nothing of a project it does not know', async () => {
  expect(await leaksFile(deps({ hub: machine({ file: async () => ({ state: 'gone' }) }), pc: machine({}) }), query, 1)).toEqual({ state: 'gone' })
  expect(await leaksFile(deps({}), { ...query, project: 'id-none' }, 1)).toBeNull()
})

it("gives the tasks that made it grow their titles, a commit's own subject where the tracker has none", async () => {
  const by = (task: string | null) => ({ task, title: `subject of ${task}`, commit: 'c1', lines: 5, bytes: 50 })
  const growth: LeakGrowth = { state: 'ok', net: { lines: 15, bytes: 150 }, by: [by('ABC-1'), by('ABC-2'), by(null)] }
  const pool = { hub: machine({ growth: async (_project, _ask, prefixes) => (prefixes.includes('ABC') ? growth : null) }) }
  const titles = async () => new Map([['ABC-1', 'Discount codes']])
  expect(await leaksGrowth(deps(pool, { titles }), query)).toMatchObject({ by: [{ title: 'Discount codes' }, { title: 'subject of ABC-2' }, { title: 'subject of null' }] })
  expect(await leaksGrowth(deps(pool, { titles: () => new Promise(() => {}) }), query)).toMatchObject({ by: [{ title: 'subject of ABC-1' }, {}, {}] })
})
