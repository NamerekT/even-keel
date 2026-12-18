// The searches of the CLI's WebSearch tool (BTN-2173): `toolUseResult.searchCount` of its result. The search runs in a
// side call to a small model that the transcript has no response of, so `usage.server_tool_use` of the responses
// stays 0; the count is priced on the response that called the tool (`docs/tally/cost.md`, "The price").

export interface WebSearchRow {
  toolUseId: string
  searches: number
}

export interface WebSearchRows {
  webSearches: Map<string, WebSearchRow>
}

export function emptyWebSearchRows(): WebSearchRows {
  return { webSearches: new Map() }
}

/** Adds the searches of a tool result row that made any; any other row adds none. */
export function noteWebSearches(rows: WebSearchRows, row: object): void {
  const entry = row as { type?: unknown; message?: unknown; toolUseResult?: unknown }
  if (entry.type !== 'user') return
  const outcome = entry.toolUseResult
  if (typeof outcome !== 'object' || outcome === null || Array.isArray(outcome)) return
  const searches = (outcome as Record<string, unknown>).searchCount
  if (typeof searches !== 'number' || !Number.isInteger(searches) || searches <= 0) return
  const content = (entry.message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return
  const block = content.find((item) => (item as { type?: unknown } | null)?.type === 'tool_result') as { tool_use_id?: unknown } | undefined
  if (typeof block?.tool_use_id !== 'string') return
  rows.webSearches.set(block.tool_use_id, { toolUseId: block.tool_use_id, searches })
}
