import { describe, expect, it } from 'vitest'
import type { FixEpisode } from '../../../src/chain/launches.js'
import { t } from '../i18n/index.js'
import { ownRow, type OwnSource } from './ownRows.js'

const RED = 'a1b2c3d4e5f6'
const FIX = 'e4f5a6b7c8d9'

function source(episodes: FixEpisode[]): OwnSource {
  return {
    fixes: { 'id-abc': episodes },
    config: { projects: { 'id-abc': { branch: 'dev' } } } as unknown as OwnSource['config'],
    projectKeys: { 'id-abc': 'ABC', 'id-rel': 'REL' },
    projectLabels: { 'id-abc': 'ABC', 'id-rel': 'REL' },
  }
}

const episode = (id: string, end: FixEpisode['end'], red: string | null = RED): FixEpisode => ({ id, red, at: '2026-11-03T12:00:00Z', end })

describe('ownRow (BTN-1955)', () => {
  it('is null for a tracker task', () => {
    expect(ownRow(source([]), 'ABC-12')).toBeNull()
  })

  it('names a landed fix by the main branch and its red commit, with the fix commit among its facts', () => {
    const row = ownRow(source([episode('ABC-FIX.1', { at: '2026-11-03T13:00:00Z', how: 'landed', commit: FIX })]), 'ABC-FIX.1')
    expect(row).toEqual({
      title: t.stats.tasks.own.fix('dev', 'a1b2c3d'),
      status: t.stats.tasks.own.status.fixed,
      done: true,
      facts: [
        { label: t.stats.tasks.own.red, value: 'a1b2c3d' },
        { label: t.stats.tasks.own.fixCommit, value: 'e4f5a6b' },
      ],
    })
  })

  it('calls a dropped or lost fix dropped and an open one running, neither done', () => {
    const lost = ownRow(source([episode('ABC-FIX.1', { at: '2026-11-03T13:00:00Z', how: 'lost', commit: null })]), 'ABC-FIX.1')
    expect(lost).toMatchObject({ status: t.stats.tasks.own.status.dropped, done: false })
    expect(ownRow(source([episode('ABC-FIX.2', null)]), 'ABC-FIX.2')).toMatchObject({ status: t.stats.tasks.own.status.running, done: false })
  })

  it('gives the green commit of an unneeded fix only when it is past the red one', () => {
    const outrun = ownRow(source([episode('ABC-FIX.1', { at: '2026-11-03T13:00:00Z', how: 'unneeded', commit: FIX })]), 'ABC-FIX.1')!
    expect(outrun.status).toBe(t.stats.tasks.own.status.unneeded)
    expect(outrun.facts.at(-1)).toEqual({ label: t.stats.tasks.own.greenAt, value: 'e4f5a6b' })
    const rerun = ownRow(source([episode('ABC-FIX.1', { at: '2026-11-03T13:00:00Z', how: 'unneeded', commit: RED })]), 'ABC-FIX.1')!
    expect(rerun.facts.map((fact) => fact.label)).toEqual([t.stats.tasks.own.red])
  })

  it('names a carry by its release and the branch it went into, with the commits it brought', () => {
    const row = ownRow(source([episode('REL-CARRY.1', { at: '2026-11-03T13:00:00Z', how: 'carried', commit: null, commits: 3 })]), 'REL-CARRY.1')
    expect(row).toEqual({
      title: t.stats.tasks.own.carry('REL', 'dev', 'a1b2c3d'),
      status: t.stats.tasks.own.status.carried,
      done: true,
      facts: [
        { label: t.stats.tasks.own.head, value: 'a1b2c3d' },
        { label: t.stats.tasks.own.commits, value: '3' },
      ],
    })
  })

  it('leaves the red commit out of a title the log never kept it for', () => {
    expect(ownRow(source([episode('ABC-FIX.1', null, null)]), 'ABC-FIX.1')?.title).toBe(t.stats.tasks.own.fix('dev', null))
  })

  it('gives an old bare name or a state not read yet the plain name of a fix, with no status', () => {
    expect(ownRow(source([]), 'ABC-FIX')).toEqual({ title: t.stats.tasks.own.anyFix, status: null, done: false, facts: [] })
    expect(ownRow(null, 'ABC-FIX.1')).toEqual({ title: t.stats.tasks.own.anyFix, status: null, done: false, facts: [] })
    expect(ownRow(source([]), 'REL-CARRY')?.title).toBe(t.stats.tasks.own.anyCarry('REL'))
    expect(ownRow(null, 'REL-CARRY.2')?.title).toBe(t.stats.tasks.own.anyCarry('REL'))
  })
})
