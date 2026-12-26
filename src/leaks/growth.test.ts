import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run.js'
import type { LeakFileAsk, LeakGrowth } from './file-model.js'
import { grownBy, readLeakGrowth } from './growth.js'
import type { LookPlaces } from './look.js'

const NOW = new Date('2026-12-20T12:00:00Z')
const rows = (from: number, count: number) => Array.from({ length: count }, (_, at) => `row(${from + at})\n`).join('')

describe('readLeakGrowth', { timeout: 60_000 }, () => {
  let root: string
  let places: LookPlaces
  const ask: LeakFileAsk = { kind: 'code', path: 'src/a.ts' }
  const growth = (of: LeakFileAsk = ask, over: Partial<LookPlaces> = {}) => readLeakGrowth({ ...places, ...over }, of, ['ABC'], async () => [], NOW)
  const lines = (found: LeakGrowth | null) => (found?.state === 'ok' ? { net: found.net.lines, by: found.by.map((each) => [each.task ?? 'none', each.title, each.lines]) } : found)
  const commit = async (day: string, message: string, files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(places.repo, path)), { recursive: true })
      writeFileSync(join(places.repo, path), text)
    }
    const date = `${day}T10:00:00Z`
    const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
    await runGit(places.repo, ['add', '-A'])
    const made = await runGit(places.repo, ['-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', message], env)
    if (made.code !== 0) throw new Error(made.out)
  }
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'leaks-growth-'))
    places = { repo: join(root, 'repo'), branch: 'trunk', git: runGit, globalDir: join(root, '.claude'), homes: [], plain: false }
    mkdirSync(places.repo)
    await runGit(places.repo, ['init', '-q', '-b', 'trunk'])
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('counts the last 30 days, the commits of one task together, a commit without a task by itself', async () => {
    await commit('2026-10-01', '[ABC-1] Start', { 'src/a.ts': rows(0, 50) })
    await commit('2026-12-01', '[ABC-2] Sums', { 'src/a.ts': rows(0, 70) })
    await commit('2026-12-02', '[ABC-2] Sums again', { 'src/a.ts': rows(0, 80) })
    await commit('2026-12-03', 'Tidy, UTF-8', { 'src/a.ts': rows(0, 85) })
    await commit('2026-12-04', '[ABC-3] Less', { 'src/a.ts': rows(0, 82) })
    expect(lines(await growth())).toEqual({ net: 32, by: [['ABC-2', 'Sums again', 30], ['none', 'Tidy, UTF-8', 5]] })
  })

  it('counts a file made meanwhile whole and follows one that was moved', async () => {
    await commit('2026-10-01', '[ABC-1] Start', { 'src/old.ts': rows(0, 50) })
    mkdirSync(join(places.repo, 'src/new'), { recursive: true })
    renameSync(join(places.repo, 'src/old.ts'), join(places.repo, 'src/new/a.ts'))
    await commit('2026-12-01', '[ABC-2] Move', { 'src/b.ts': `${'text(1)\n'.repeat(30)}` })
    await commit('2026-12-02', '[ABC-3] More', { 'src/new/a.ts': rows(0, 60) })
    expect(lines(await growth({ kind: 'code', path: 'src/new/a.ts' }))).toEqual({ net: 10, by: [['ABC-3', 'More', 10]] })
    expect(lines(await growth({ kind: 'code', path: 'src/b.ts' }))).toEqual({ net: 30, by: [['ABC-2', 'Move', 30]] })
  })

  it('counts a file split off another as made then', async () => {
    await commit('2026-10-01', '[ABC-1] Start', { 'src/whole.ts': rows(0, 100) })
    await commit('2026-12-01', '[ABC-2] Split', { 'src/a.ts': rows(0, 90) })
    await commit('2026-12-02', '[ABC-3] More', { 'src/a.ts': rows(0, 95) })
    expect(lines(await growth())).toEqual({ net: 95, by: [['ABC-2', 'Split', 90], ['ABC-3', 'More', 5]] })
  })

  it('says nothing changed in a file nobody touched, and nothing at all of one outside git', async () => {
    await commit('2026-10-01', '[ABC-1] Start', { 'src/a.ts': rows(0, 50) })
    expect(await growth()).toEqual({ state: 'ok', net: { lines: 0, bytes: 0 }, by: [] })
    expect(await growth({ kind: 'instructions', level: 'user', name: 'CLAUDE.md' })).toEqual({ state: 'untracked' })
    expect(await growth({ kind: 'instructions', level: 'memory', name: 'MEMORY.md' })).toEqual({ state: 'untracked' })
    expect(await growth(ask, { plain: true })).toEqual({ state: 'untracked' })
    expect(await growth({ kind: 'code', path: 'src/gone.ts' })).toEqual({ state: 'gone' })
    expect(await growth({ kind: 'code', path: '../a.ts' })).toBeNull()
  })
})

describe('grownBy', () => {
  const commit = (message: string, lines: number) => ({ commit: `c${lines}`, message, lines, bytes: lines * 10 })

  it('finds the key wherever the message has it and names the task without it', () => {
    const found = grownBy([commit('feat: sums (ABC-1)', 9), commit('ABC-2: rows', 8), commit('Merge the rows\n\nTask: GH-12', 7)], ['ABC', 'GH'], 'lines')
    expect(found.map(({ task, title }) => [task, title])).toEqual([
      ['ABC-1', 'feat: sums'],
      ['ABC-2', 'rows'],
      ['GH-12', 'Merge the rows'],
    ])
  })

  it('names the three that added most, never one that made the file shorter', () => {
    expect(grownBy([commit('a', 1), commit('b', 4), commit('c', 3), commit('d', -9), commit('e', 2)], [], 'bytes').map((each) => each.title)).toEqual(['b', 'c', 'e'])
  })
})
