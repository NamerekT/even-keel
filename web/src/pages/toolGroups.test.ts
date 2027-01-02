import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { editTotals, feedEntries, openedTabs, summarize, toolKind } from './toolGroups.js'

const minute = (value: number) => new Date(Date.UTC(2026, 0, 1, 12, value)).toISOString()
const text = (at: number, value = 'note'): FeedLine => ({ at: minute(at), kind: 'text', text: value })
const call = (at: number, name: string, id: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: minute(at), kind: 'tool', text: name, name, tool: id, ...extra })

describe('feedEntries', () => {
  it('puts the calls between two texts into one group', () => {
    const entries = feedEntries([text(0), call(0, 'Read', 'a'), call(1, 'Edit', 'b'), text(1), call(2, 'Bash', 'c')])
    expect(entries.map((entry) => (entry.kind === 'tools' ? entry.calls.map((each) => each.line.tool) : entry.kind))).toEqual([
      'line',
      ['a', 'b'],
      'line',
      ['c'],
    ])
  })

  it('folds the image and the failed line of a call into it, and keeps them when the call is unknown', () => {
    const entries = feedEntries([
      call(0, 'Read', 'a'),
      call(0, 'Bash', 'b'),
      { at: minute(0), kind: 'image', text: 'shot.png', tool: 'a', images: 1 },
      { at: minute(0), kind: 'failed', text: 'Exit code 1', tool: 'b' },
      { at: minute(0), kind: 'failed', text: 'lost', tool: 'z' },
    ])
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ kind: 'tools', calls: [{ failure: null }, { failure: 'Exit code 1' }] })
    expect(entries[1]).toMatchObject({ kind: 'line', line: { kind: 'failed', text: 'lost' } })
  })

  it('shows a refused send of files as a failed call, never as a card of files (BTN-2204)', () => {
    const send = call(0, 'SendUserFile', 'b', { share: { caption: 'Run', files: ['run.mp4'], folder: '/repo' } })
    expect(feedEntries([send])).toEqual([{ kind: 'line', line: send }])
    const failed: FeedLine = { at: minute(0), kind: 'failed', text: 'run.mp4 is 1.40 GB', tool: 'b' }
    expect(feedEntries([send, failed])).toEqual([{ kind: 'tools', calls: [{ line: send, failure: 'run.mp4 is 1.40 GB' }] }])
  })

  it('keeps a message to another session out of the groups, with the error of its sending (BTN-2216)', () => {
    const send = call(0, 'SendMessage', 'b', { peer: { way: 'to', name: 'Docs', message: 'Hi.' } })
    const failed: FeedLine = { at: minute(0), kind: 'failed', text: 'not sent', tool: 'b' }
    const entries = feedEntries([call(0, 'Read', 'a'), send, failed, call(0, 'Read', 'c')])
    expect(entries.map((entry) => entry.kind)).toEqual(['tools', 'line', 'tools'])
    expect(entries[1]).toEqual({ kind: 'line', line: send, failure: 'not sent' })
  })

  it('marks a call whose approval expired and keeps the closing line after its group (EKR-140)', () => {
    const closing: FeedLine = { at: minute(2), kind: 'error', text: '', notice: { code: 'session.approvalExpired', params: { tool: 'Bash' } } }
    const entries = feedEntries([call(0, 'Bash', 'b'), { at: minute(2), kind: 'failed', text: 'timed out', tool: 'b', expired: true }, closing])
    expect(entries[0]).toMatchObject({ kind: 'tools', calls: [{ failure: 'timed out', expired: true }] })
    expect(entries.at(-1)).toEqual({ kind: 'line', line: closing })
  })

  it("marks a call the user stopped, its error no failure of the group, and shows no line of its own (BTN-2129)", () => {
    const entries = feedEntries([
      call(0, 'Bash', 'a'),
      { at: minute(0), kind: 'failed', text: 'Exit code 1', tool: 'a' },
      { at: minute(0), kind: 'stopped', text: '', tool: 'a' },
      call(1, 'Bash', 'b'),
      { at: minute(1), kind: 'stopped', text: '', tool: 'b' },
      { at: minute(1), kind: 'stopped', text: '', tool: 'lost' },
    ])
    expect(entries).toHaveLength(1)
    const [group] = entries
    expect(group).toMatchObject({ kind: 'tools', calls: [{ failure: 'Exit code 1', stopped: true }, { failure: null, stopped: true }] })
    expect(summarize(group!.kind === 'tools' ? group!.calls : []).failed).toBe(0)
  })

  it('keeps no stop mark on a call that ended by itself before the stop, the note taken already (BTN-2852)', () => {
    const stop = (id: string): FeedLine => ({ at: minute(0), kind: 'stopped', text: '', tool: id })
    const ends = { passed: { failed: false }, unsure: { failed: false, unsure: true }, failed: { failed: true }, killed: { failed: false, stopped: true } } as const
    const [group] = feedEntries(Object.entries(ends).flatMap(([id, ended]) => [call(0, 'Bash', id, { ended }), stop(id)]))
    expect(group!.kind === 'tools' && group!.calls.map((each) => each.stopped === true)).toEqual([false, false, true, true])
  })

  it('lets a question break the group', () => {
    const ask: FeedLine = { ...call(0, 'AskUserQuestion', 'q'), ask: { id: 'q', questions: [] } }
    const entries = feedEntries([call(0, 'Read', 'a'), ask, call(0, 'Read', 'b')])
    expect(entries.map((entry) => entry.kind)).toEqual(['tools', 'line', 'tools'])
  })

  it('lets files the session sent the user break the group', () => {
    const share: FeedLine = { ...call(0, 'SendUserFile', 'audit'), share: { caption: 'Audit', files: ['a.md'], folder: 'C:\\repo' } }
    const entries = feedEntries([call(0, 'Read', 'a'), share, call(0, 'Read', 'b')])
    expect(entries.map((entry) => entry.kind)).toEqual(['tools', 'line', 'tools'])
  })

  it('shows a secret request as a line of its own, never folded into a group (BTN-2075)', () => {
    const secret: FeedLine = { ...call(0, 'mcp__plugin_secrets_secrets__secret_request', 'x'), secret: { name: 'API_KEY', outcome: 'given' } }
    const entries = feedEntries([call(0, 'Read', 'a'), secret, call(0, 'Read', 'b')])
    expect(entries.map((entry) => entry.kind)).toEqual(['tools', 'line', 'tools'])
  })

  it('puts a time mark between events more than five minutes apart', () => {
    const entries = feedEntries([text(0), call(1, 'Read', 'a'), call(9, 'Read', 'b'), text(14), text(20)])
    expect(entries.map((entry) => (entry.kind === 'gap' ? `gap ${entry.at}` : entry.kind))).toEqual([
      'line',
      'tools',
      'line',
      `gap ${minute(20)}`,
      'line',
    ])
  })
})

describe('summarize', () => {
  it('counts files once, calls of the rest, failures and the lines edited', () => {
    const summary = summarize(
      [
        call(0, 'Edit', 'a', { subject: 'C:/w/a.ts', added: 3, removed: 1 }),
        call(0, 'Edit', 'b', { subject: 'C:/w/a.ts', added: 1, removed: 0 }),
        call(0, 'Write', 'c', { subject: 'C:/w/b.ts', added: 5, removed: 0 }),
        call(0, 'Read', 'd', { subject: 'C:/w/a.ts' }),
        call(0, 'Grep', 'e'),
        call(0, 'Bash', 'f'),
        call(0, 'Shell', 'g'),
        call(0, 'mcp__huly__get_issue', 'h'),
      ].map((line) => ({ line, failure: line.tool === 'f' ? 'Exit code 1' : null })),
    )
    expect(summary).toEqual({ counts: { edit: 2, read: 1, search: 1, run: 2, page: 0, other: 1 }, failed: 1, size: { added: 9, removed: 1 } })
  })

  it('counts the steps of the browser, a call without any as one', () => {
    const calls = [
      call(0, 'mcp__browser__tab_open', 'a', { page: { does: 'open', tab: 'main' } }),
      call(0, 'mcp__browser__tab_act', 'b', { page: { does: 'act', tab: 'main', steps: ['click', 'type', 'press'] } }),
    ]
    expect(summarize(calls.map((line) => ({ line, failure: null }))).counts).toMatchObject({ page: 4, other: 0 })
  })

  it('has no size when no call edits', () => {
    expect(summarize([{ line: call(0, 'Read', 'a'), failure: null }]).size).toBeNull()
  })
})

describe('openedTabs', () => {
  const page = (does: 'open' | 'close' | 'act', tab: string, url?: string, failure: string | null = null) => ({
    line: call(0, `mcp__browser__tab_${does}`, 'x', { page: { does, tab, ...(url !== undefined && { url }) } }),
    failure,
  })

  it('gives each tab once with its last address, without one closed again', () => {
    expect(
      openedTabs([page('open', 'main', 'http://localhost/a'), page('open', 'shop'), page('open', 'cart', 'http://localhost/c'), page('close', 'cart'), page('act', 'main'), page('open', 'main', 'http://localhost/b')]),
    ).toEqual([{ tab: 'main', url: 'http://localhost/b' }, { tab: 'shop' }])
  })

  it('keeps the file a tab was opened from', () => {
    const opened = { line: call(0, 'mcp__browser__tab_open', 'x', { page: { does: 'open' as const, tab: 'main', file: 'a.html' } }), failure: null }
    expect(openedTabs([page('open', 'main', 'http://localhost/a'), opened])).toEqual([{ tab: 'main', file: 'a.html' }])
  })

  it('takes no tab that did not open', () => {
    expect(openedTabs([page('open', 'main', 'http://localhost/a', 'The site did not answer')])).toEqual([])
  })
})

describe('toolKind', () => {
  it('sorts the tools of both agents', () => {
    expect(['Edit', 'MultiEdit', 'NotebookEdit', 'Write', 'Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Shell', 'Skill', undefined].map(toolKind)).toEqual([
      'edit',
      'edit',
      'edit',
      'edit',
      'read',
      'search',
      'search',
      'run',
      'run',
      'run',
      'other',
      'other',
    ])
  })
})

describe('editTotals', () => {
  it('sums the edits of the transcript, null without any', () => {
    expect(editTotals([call(0, 'Edit', 'a', { added: 2, removed: 1 }), text(0), call(0, 'Write', 'b', { added: 4, removed: 0 })])).toEqual({ added: 6, removed: 1 })
    expect(editTotals([text(0), call(0, 'Read', 'a')])).toBeNull()
  })
})
