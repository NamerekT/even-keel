import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { backfillServiceRows, SERVICE_ROWS_VERSION, type ServiceRowsBackfill } from './service-rows.js'
import type { ExperimentRow } from './parse.js'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tally-experiments-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const transcript = (name: string, atis: string) => {
  const path = join(dir, name)
  writeFileSync(path, [
    JSON.stringify({ type: 'atis-latch', atis, sessionId: name }),
    JSON.stringify({ type: 'user', uuid: `${name}-u1`, sessionId: name, timestamp: '2026-12-11T10:00:00.000Z', message: { role: 'user', content: 'hi' } }),
  ].join('\n') + '\n')
  return { path, account: 'global' }
}

function memory(done: string | null = null): ServiceRowsBackfill & { rows: ExperimentRow[]; mark: string | null } {
  const store = {
    rows: [] as ExperimentRow[],
    mark: done,
    done: async () => store.mark,
    finish: async (version: string) => {
      store.mark = version
    },
    write: async (batch: { experiments: Map<string, ExperimentRow> }) => {
      store.rows.push(...batch.experiments.values())
    },
  }
  return store
}

it('reads every transcript once for its experiment ids, skipping a file it cannot read', async () => {
  const store = memory()
  const logged: string[] = []
  const sources = [transcript('s1', 'c924c2659fbf878d'), { path: join(dir, 'gone.jsonl'), account: 'global' }, transcript('s2', '')]
  expect(await backfillServiceRows(sources, store, 1024, (line) => logged.push(line))).toBe(true)
  expect(store.rows.map((row) => [row.sessionId, row.atis, row.firstSeen])).toEqual([
    ['s1', 'c924c2659fbf878d', '2026-12-11T10:00:00.000Z'],
    ['s2', '', '2026-12-11T10:00:00.000Z'],
  ])
  expect(store.mark).toBe(SERVICE_ROWS_VERSION)
  expect(logged.some((line) => line.includes('gone.jsonl'))).toBe(true)

  expect(await backfillServiceRows(sources, store, 1024, () => {})).toBe(false)
  expect(store.rows).toHaveLength(2)
})

it('stops before the mark when a write fails, for the next run', async () => {
  const store = memory()
  store.write = async () => {
    throw new Error('the hub is away')
  }
  await expect(backfillServiceRows([transcript('s1', 'c924c2659fbf878d')], store, 1024, () => {})).rejects.toThrow('the hub is away')
  expect(store.mark).toBeNull()
})

it('reads the web searches of tool results too, though they have a uuid', async () => {
  const path = join(dir, 's3')
  writeFileSync(path, JSON.stringify({
    type: 'user', uuid: 's3-u2', sessionId: 's3', timestamp: '2026-12-11T10:00:00.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Web search results' }] },
    toolUseResult: { query: 'q', results: [], searchCount: 1 },
  }) + '\n')
  const searches: unknown[] = []
  const store = { ...memory(), write: async (batch: { webSearches: Map<string, unknown>; lines: Map<string, unknown> }) => {
    expect(batch.lines.size).toBe(0)
    searches.push(...batch.webSearches.values())
  } }
  await backfillServiceRows([{ path, account: 'global' }], store, 1024, () => {})
  expect(searches).toEqual([{ toolUseId: 'toolu_1', searches: 1 }])
})
