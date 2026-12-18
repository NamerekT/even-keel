import { expect, it } from 'vitest'
import { emptyWebSearchRows, noteWebSearches } from './web-searches.js'

const result = (toolUseId: string, toolUseResult: unknown) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'Web search results' }] },
  toolUseResult,
})

it('takes the searches of a web search result by its tool call', () => {
  const rows = emptyWebSearchRows()
  noteWebSearches(rows, result('toolu_1', { query: 'q', results: [], durationSeconds: 5.6, searchCount: 2 }))
  expect([...rows.webSearches.values()]).toEqual([{ toolUseId: 'toolu_1', searches: 2 }])
})

it('takes nothing from a result without searches, another row or a broken count', () => {
  const rows = emptyWebSearchRows()
  noteWebSearches(rows, result('toolu_1', { query: 'q', searchCount: 0 }))
  noteWebSearches(rows, result('toolu_2', { stdout: 'ok' }))
  noteWebSearches(rows, result('toolu_3', { searchCount: 'two' }))
  noteWebSearches(rows, result('toolu_4', 'Error: denied'))
  noteWebSearches(rows, { type: 'assistant', toolUseResult: { searchCount: 1 }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_5' }] } })
  noteWebSearches(rows, { type: 'user', toolUseResult: { searchCount: 1 }, message: { content: 'text' } })
  expect(rows.webSearches.size).toBe(0)
})
