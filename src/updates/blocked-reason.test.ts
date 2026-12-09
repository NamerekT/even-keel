import { describe, expect, it } from 'vitest'
import { englishOf, notice, type Notice } from '../notice/notice.js'
import type { UpdateRecord } from './model.js'
import { shownReason } from './blocked-reason.js'

const newer = notice('storage.newer', { file: '/data/state/packages.json', version: 42, known: 41 })
const newerDatabase = notice('storage.newerDatabase', { file: '/data/state/even-keel', version: 30, known: 29 })

function record(overrides: Partial<UpdateRecord> = {}): UpdateRecord {
  return {
    mode: 'update',
    from: { version: '0.4.2', commit: 'aaaa', branch: null, tag: 'v0.4.2', storage: null },
    to: { version: '0.4.3', tag: 'v0.4.3' },
    startedAt: '2026-12-09T10:00:00.000Z',
    finishedAt: '2026-12-09T10:05:00.000Z',
    failed: { step: 'answer', output: 'the service did not answer' },
    rollback: { failed: { step: 'answer', output: 'the service did not answer' } },
    seen: false,
    ...overrides,
  }
}

describe('shownReason (BTN-2019)', () => {
  it('after a failed update rolled back, names the version to bring back and its command for a package', () => {
    const shown = shownReason(newer, record(), '0.4.2', 'npm')
    expect(shown).toEqual({ code: 'storage.newerRolledBack', params: { from: '0.4.2', to: '0.4.3', command: 'even-keel update 0.4.3', checkout: false } })
    expect(englishOf(shown)).not.toContain('/data/')
  })

  it("a checkout's command checks out the tag and builds, then says to start the service", () => {
    const shown = shownReason(newerDatabase, record(), '0.4.2', 'git')
    expect(shown).toEqual({
      code: 'storage.newerRolledBack',
      params: { from: '0.4.2', to: '0.4.3', command: 'git checkout v0.4.3\nnpm ci\nnpm run build', checkout: true },
    })
    expect(englishOf(shown)).toContain('start the service')
  })

  it('without such a record, says it without the path and gives the update to the latest version', () => {
    const shown = shownReason(newer, null, '0.4.2', 'npm')
    expect(shown).toEqual({ code: 'storage.newerShown', params: { version: 42, known: 41, command: 'even-keel update', checkout: false } })
    expect(englishOf(shown)).not.toContain('/data/')
    expect(englishOf(shown)).not.toContain('.bak')
  })

  it('a checkout without a known version gets no command', () => {
    expect(shownReason(newer, null, '0.4.2', 'git')).toEqual({ code: 'storage.newerShown', params: { version: 42, known: 41, checkout: true } })
  })

  it('a record that names a newer version than this one gives the update to it, the failure aside', () => {
    const succeeded = record({ failed: null, rollback: null })
    expect(shownReason(newer, succeeded, '0.4.2', 'npm')).toEqual({
      code: 'storage.newerShown',
      params: { version: 42, known: 41, to: '0.4.3', command: 'even-keel update 0.4.3', checkout: false },
    })
    const reverted = record({ mode: 'revert', from: { ...record().from, version: '0.4.3', tag: 'v0.4.3' }, to: { version: '0.4.2', tag: 'v0.4.2' }, failed: null, rollback: null })
    expect(shownReason(newer, reverted, '0.4.2', 'git').params).toMatchObject({ to: '0.4.3', command: 'git checkout v0.4.3\nnpm ci\nnpm run build' })
  })

  it('an older record, a rebuild or a follow names no version', () => {
    const older = record({ from: { ...record().from, version: '0.4.1', tag: 'v0.4.1' }, to: { version: '0.4.2', tag: 'v0.4.2' }, failed: null, rollback: null })
    expect(shownReason(newer, older, '0.4.2', 'npm').params).not.toHaveProperty('to')
    expect(shownReason(newer, record({ mode: 'rebuild', to: { version: '0.4.3', tag: 'abcdef12' } }), '0.4.2', 'git').params).not.toHaveProperty('to')
    expect(shownReason(newer, record({ mode: 'follow' }), '0.4.2', 'git').params).not.toHaveProperty('to')
  })

  it('other refusals are shown as they are', () => {
    const damaged: Notice = notice('storage.damaged', { file: '/data/state/chain.json' })
    expect(shownReason(damaged, record(), '0.4.2', 'npm')).toBe(damaged)
  })
})
