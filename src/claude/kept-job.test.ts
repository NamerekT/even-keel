import { describe, expect, it } from 'vitest'
import { sessionArgs } from './cli.js'
import { keptResume } from './kept-job.js'

const plugin = (dir: string) => ({ package: 'tasks@even-keel', dir, name: 'tasks' })
const extras = { settings: '{"a":1}', mcp: [{ name: 'tasks', plugin: 'tasks', url: 'http://127.0.0.1:1/mcp/tasks' }], plugins: [plugin('/packages/tasks/1.0.0')] }
const flags = sessionArgs('ABC-1', 'opus', extras)
// The daemon saves the flags without `--bg` and moves `--model` to the end.
const saved = [...flags.slice(1).filter((each, index, all) => each !== '--model' && all[index - 1] !== '--model'), '--model', 'opus']
const job = (fields: Record<string, unknown> = {}) => JSON.stringify({ state: 'done', tempo: 'idle', respawnFlags: saved, ...fields })

describe('keptResume', () => {
  it('has no saved job without its file', () => {
    expect(keptResume(undefined, flags)).toBe('none')
  })

  it.each(['done', 'stopped'])('goes on in place in a settled %s job whose saved flags are the session\'s, in any order', (state) => {
    expect(keptResume(job({ state }), flags)).toBe('in-place')
  })

  it('goes on in place when only the model or the effort changed: they apply from the next launch', () => {
    expect(keptResume(job(), sessionArgs('ABC-1', 'haiku', { ...extras, effort: 'max' }))).toBe('in-place')
  })

  it.each([
    ['a job the daemon left working', { state: 'working', tempo: 'active' }],
    ['a job still active', { tempo: 'active' }],
    ['a failed job', { state: 'failed' }],
    ['a job reaped mid-work', { state: 'stopped', reapedMidWorkAt: '2026-11-28T10:00:00.000Z' }],
    ['a job reaped unsettled', { reapedUnsettledAt: '2026-11-28T10:00:00.000Z' }],
  ])('passes the flags for %s, which the daemon resumes as a copy without them', (_name, fields) => {
    expect(keptResume(job(fields), flags)).toBe('unsettled')
  })

  it('passes the flags for an unreadable job file', () => {
    expect(keptResume('{', flags)).toBe('unsettled')
  })

  it('passes the flags when the saved set is not the session\'s: a package, the settings or the name changed', () => {
    expect(keptResume(job({ respawnFlags: ['--model', 'claude-haiku-5-5'] }), flags)).toBe('other-flags')
    expect(keptResume(job(), sessionArgs('ABC-1', 'opus', { ...extras, plugins: [] }))).toBe('other-flags')
    expect(keptResume(job(), sessionArgs('ABC-1', 'opus', { ...extras, settings: '{"a":2}' }))).toBe('other-flags')
    expect(keptResume(job(), sessionArgs('ABC-2', 'opus', extras))).toBe('other-flags')
    expect(keptResume(job({ respawnFlags: undefined }), flags)).toBe('other-flags')
  })

  it('counts a repeated flag as many times as it is given', () => {
    const two = sessionArgs('ABC-1', 'opus', { ...extras, plugins: [plugin('/a'), plugin('/b')] })
    const once = sessionArgs('ABC-1', 'opus', { ...extras, plugins: [plugin('/a')] })
    expect(keptResume(job({ respawnFlags: once.slice(1) }), two)).toBe('other-flags')
    expect(keptResume(job({ respawnFlags: two.slice(1) }), two)).toBe('in-place')
  })

  it('takes a plugin folder spelled another way for the same folder on Windows', () => {
    const windows = sessionArgs('ABC-1', null, { plugins: [plugin('D:\\packages\\tasks')] })
    expect(keptResume(job({ respawnFlags: ['--plugin-dir', 'd:/packages/tasks', '--permission-mode', 'auto', '-n', 'ABC-1'] }), windows, 'win32')).toBe('in-place')
  })
})
