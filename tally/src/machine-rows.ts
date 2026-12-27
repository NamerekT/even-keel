import type { Batch, CallRow, ExperimentRow, LineRow, MessageRow, ResultRow, SessionRow } from './parse.js'
import type { SessionCostModelRow, SessionCostRow } from './cost-state.js'
import type { ApiRequestRow, RequestBetasRow } from './requests.js'
import type { PromptBlockRow, PromptShapeRow, SessionShapeRow } from './shapes.js'
import type { WebSearchRow } from './web-searches.js'
import type { ShellEditRow } from './shell-edits.js'

/**
 * What a machine elsewhere sends its hub of one read chunk (BTN-1280, `docs/tally.md`, "Machines elsewhere"): the rows
 * its loaders parsed. No rule rows: a machine's own environment is its administrator's, not the hub's rule history.
 * `experiments` (BTN-2166), the prompt shapes (BTN-2167), the request parameters (BTN-2168) and the CLI's session
 * totals (BTN-2169), the web searches (BTN-2173) and the files shell calls changed (BTN-2593) are absent from a machine of
 * older code.
 */
export interface MachineRows {
  lines: LineRow[]
  messages: MessageRow[]
  calls: CallRow[]
  results: ResultRow[]
  sessions: SessionRow[]
  experiments?: ExperimentRow[]
  promptBlocks?: PromptBlockRow[]
  promptShapes?: PromptShapeRow[]
  sessionShapes?: SessionShapeRow[]
  requestBetas?: RequestBetasRow[]
  apiRequests?: ApiRequestRow[]
  sessionCosts?: SessionCostRow[]
  sessionCostModels?: SessionCostModelRow[]
  webSearches?: WebSearchRow[]
  shellEdits?: ShellEditRow[]
}

export function rowsOf(batch: Batch): MachineRows {
  return {
    lines: [...batch.lines.values()],
    messages: [...batch.messages.values()],
    calls: [...batch.calls.values()],
    results: [...batch.results.values()],
    sessions: [...batch.sessions.values()],
    ...serviceRowsOf(batch),
  }
}

/** Only the service rows of a batch: what the backfill sends. */
export function serviceRowsOf(batch: Batch): Pick<MachineRows, (typeof OPTIONAL)[number]> {
  return {
    experiments: [...batch.experiments.values()],
    promptBlocks: [...batch.promptBlocks.values()],
    promptShapes: [...batch.promptShapes.values()],
    sessionShapes: [...batch.sessionShapes.values()],
    requestBetas: [...batch.requestBetas.values()],
    apiRequests: [...batch.apiRequests.values()],
    sessionCosts: [...batch.sessionCosts.values()],
    sessionCostModels: [...batch.sessionCostModels.values()],
    webSearches: [...batch.webSearches.values()],
    shellEdits: [...batch.shellEdits.values()],
  }
}

export const noRows = (rows: MachineRows): boolean =>
  [...LISTS, ...OPTIONAL].every((name) => (rows[name]?.length ?? 0) === 0)

/**
 * The account of a machine's row in the hub's database: `global` there is another folder than the hub's `global`, and
 * the limit shares and the spend by account must not mix them.
 */
export const machineAccount = (account: string, machine: string): string => `${account}@${machine}`

const LISTS = ['lines', 'messages', 'calls', 'results', 'sessions'] as const
/** In the order a post carries them: a shape's blocks before the shape, the shape before a session's use of it. */
export const OPTIONAL = ['experiments', 'promptBlocks', 'promptShapes', 'sessionShapes', 'requestBetas', 'apiRequests', 'sessionCosts', 'sessionCostModels', 'webSearches', 'shellEdits'] as const

/** The rows as they came over the wire: every list an array of objects; anything else is refused whole. */
export function isMachineRows(value: unknown): value is MachineRows {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const rows = value as Record<string, unknown>
  const objects = (name: string) => Array.isArray(rows[name]) && (rows[name] as unknown[]).every((row) => typeof row === 'object' && row !== null && !Array.isArray(row))
  return LISTS.every(objects) && OPTIONAL.every((name) => rows[name] === undefined || objects(name))
}
