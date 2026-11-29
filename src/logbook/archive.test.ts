import { describe, expect, it } from 'vitest'
import { TranscriptFold } from '../sessions/transcript.js'
import { archiveOrder, foldArchived, type ArchivedRow } from './archive.js'

const T1 = '2026-11-20T14:31:05.000Z'
const T2 = '2026-11-20T14:32:00.000Z'
const base = { sessionId: 's1', cwd: '/home/user/repo', gitBranch: 'abc-7/fix' }

const records: Record<string, unknown>[] = [
  { ...base, type: 'user', uuid: 'u1', parentUuid: null, timestamp: T1, message: { role: 'user', content: 'ABC-7 fix the flaky test' } },
  { type: 'file-history-snapshot', messageId: 'x', snapshot: {} },
  { ...base, type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: T2, message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Looking at the gateway test.' }] } },
  { ...base, type: 'assistant', uuid: 'a2', parentUuid: 'a1', timestamp: T2, message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } },
  { ...base, type: 'user', uuid: 'r1', parentUuid: 'a2', timestamp: T2, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'exit 1: port taken' }] } },
]

const rowsOf = (list: Record<string, unknown>[]): ArchivedRow[] =>
  list.filter((each) => typeof each.uuid === 'string').map((raw) => ({ at: (raw.timestamp as string | undefined) ?? null, raw }))

function liveFeed(results = false) {
  const fold = new TranscriptFold(Infinity, true, undefined, { results })
  for (const record of records) fold.push(JSON.stringify(record))
  return fold.summary().feed
}

describe('archiveOrder', () => {
  it('goes by time, and a record of the same time after the one it answers', () => {
    const shuffled = rowsOf([records[4]!, records[3]!, records[2]!, records[0]!])
    expect(archiveOrder(shuffled).map((row) => row.raw.uuid)).toEqual(['u1', 'a1', 'a2', 'r1'])
  })
})

describe('foldArchived', () => {
  it('gives the lines and numbers of the live read, from records kept out of order', () => {
    const archived = foldArchived(rowsOf([...records].reverse()))
    expect(archived.lines).toEqual(liveFeed())
    expect(archived.lines.map((line) => line.entry)).toEqual(liveFeed().map((line) => line.entry))
    expect(archived).toMatchObject({ workdir: '/home/user/repo', last: T2 })
  })

  it("puts the calls' outputs on their lines when asked", () => {
    expect(foldArchived(rowsOf(records), true).lines).toEqual(liveFeed(true))
  })
})
