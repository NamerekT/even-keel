// The CLI's own totals of a session (`cost-state`, BTN-2169): a service row without a uuid, written as the process
// exits, as running totals of the whole session — subagents and side calls the transcript has no response of included.
// A resumed process starts from the last totals, so a session keeps its largest row (`docs/tally/schema.md`).

export interface SessionCostRow {
  sessionId: string
  /** `startTime`: the session's first start; a resume keeps it. */
  started: string | null
  costUsd: number
  apiMs: number
  apiMsWithoutRetries: number
  toolMs: number
  durationMs: number
  linesAdded: number
  linesRemoved: number
  unknownModelCost: boolean
}

export interface SessionCostModelRow {
  sessionId: string
  model: string
  input: number
  output: number
  thinking: number
  cacheRead: number
  cacheWrite: number
  cacheWrite5m: number
  cacheWrite1h: number
  webSearches: number
  costUsd: number
}

export interface CostStateRows {
  sessionCosts: Map<string, SessionCostRow>
  /** Keyed by the session and the model joined by a NUL. */
  sessionCostModels: Map<string, SessionCostModelRow>
}

export function emptyCostStateRows(): CostStateRows {
  return { sessionCosts: new Map(), sessionCostModels: new Map() }
}

/** Adds the rows of a `cost-state` line, keeping each session's and model's largest; any other line adds none. */
export function noteCostState(rows: CostStateRows, entry: Record<string, unknown> | { type?: unknown }): void {
  const line = entry as Record<string, unknown>
  if (line.type !== 'cost-state') return
  const sessionId = typeof line.sessionId === 'string' && line.sessionId !== '' ? line.sessionId : null
  const costUsd = num(line.totalCostUSD)
  if (sessionId === null || costUsd === null) return

  const row: SessionCostRow = {
    sessionId,
    started: typeof line.startTime === 'number' && Number.isFinite(line.startTime) ? new Date(line.startTime).toISOString() : null,
    costUsd,
    apiMs: count(line.totalAPIDuration),
    apiMsWithoutRetries: count(line.totalAPIDurationWithoutRetries),
    toolMs: count(line.totalToolDuration),
    durationMs: count(line.totalDuration),
    linesAdded: count(line.totalLinesAdded),
    linesRemoved: count(line.totalLinesRemoved),
    unknownModelCost: line.hasUnknownModelCost === true,
  }
  const held = rows.sessionCosts.get(sessionId)
  if (held === undefined || larger(row.costUsd, row.durationMs, held.costUsd, held.durationMs)) rows.sessionCosts.set(sessionId, row)

  for (const [model, value] of Object.entries(obj(line.modelUsage))) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const usage = value as Record<string, unknown>
    const modelRow: SessionCostModelRow = {
      sessionId,
      model,
      input: count(usage.inputTokens),
      output: count(usage.outputTokens),
      thinking: count(usage.thinkingTokens),
      cacheRead: count(usage.cacheReadInputTokens),
      cacheWrite: count(usage.cacheCreationInputTokens),
      cacheWrite5m: count(usage.cacheCreationEphemeral5mInputTokens),
      cacheWrite1h: count(usage.cacheCreationEphemeral1hInputTokens),
      webSearches: count(usage.webSearchRequests),
      costUsd: num(usage.costUSD) ?? 0,
    }
    const key = `${sessionId}\u0000${model}`
    const heldModel = rows.sessionCostModels.get(key)
    if (heldModel === undefined || larger(modelRow.costUsd, modelRow.output, heldModel.costUsd, heldModel.output)) {
      rows.sessionCostModels.set(key, modelRow)
    }
  }
}

/** The order the database's upsert keeps too: cost first, then the second counter. */
const larger = (cost: number, next: number, heldCost: number, heldNext: number): boolean =>
  cost > heldCost || (cost === heldCost && next >= heldNext)

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const count = (value: unknown): number => {
  const n = num(value)
  return n === null || n < 0 ? 0 : Math.round(n)
}

const obj = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
