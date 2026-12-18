import { createHash } from 'node:crypto'

// The system prompt and tool definitions the CLI sent the API (`api-request-shape`, BTN-2167). The service row has no
// uuid, so `lines` never keeps it. Whole shapes barely repeat (each carries its own environment block), so every system
// text and every tool definition is kept once by its own hash, and a shape is the ordered list of those hashes.

export type BlockKind = 'system' | 'tool'

export interface PromptBlockRow {
  hash: string
  kind: BlockKind
  /** The tool's name; null for a system block. */
  name: string | null
  /** A tool sent with `defer_loading`: the model sees it only after a tool search. */
  deferred: boolean
  chars: number
  /** A system block's text, a tool's definition as JSON. */
  text: string
}

export interface PromptShapeRow {
  shapeHash: string
  version: string | null
  blocks: string[]
  firstSeen: string | null
}

export interface SessionShapeRow {
  sessionId: string
  agentId: string
  shapeHash: string
  firstSeen: string | null
  lastSeen: string | null
}

export interface ShapeRows {
  promptBlocks: Map<string, PromptBlockRow>
  promptShapes: Map<string, PromptShapeRow>
  sessionShapes: Map<string, SessionShapeRow>
}

export function emptyShapeRows(): ShapeRows {
  return { promptBlocks: new Map(), promptShapes: new Map(), sessionShapes: new Map() }
}

export const blockHash = (kind: BlockKind, text: string): string => createHash('sha256').update(`${kind}\u0000${text}`).digest('hex')

/** Adds the rows of an `api-request-shape` line; any other line, or one without its hash, session or body, adds none. */
export function noteShape(rows: ShapeRows, entry: { type?: unknown; sessionId?: unknown; agentId?: unknown; shapeHash?: unknown; shape?: unknown; version?: unknown; timestamp?: unknown }): void {
  if (entry.type !== 'api-request-shape') return
  const sessionId = str(entry.sessionId)
  const shapeHash = str(entry.shapeHash)
  const shape = entry.shape
  if (sessionId === null || shapeHash === null || typeof shape !== 'object' || shape === null || Array.isArray(shape)) return
  const at = str(entry.timestamp)

  const known = rows.promptShapes.get(shapeHash)
  if (known === undefined) {
    const { system, tools } = shape as { system?: unknown; tools?: unknown }
    const blocks = [
      ...list(system).map((item) => block('system', item)),
      ...list(tools).map((item) => block('tool', item)),
    ]
    for (const row of blocks) if (!rows.promptBlocks.has(row.hash)) rows.promptBlocks.set(row.hash, row)
    rows.promptShapes.set(shapeHash, { shapeHash, version: str(entry.version), blocks: blocks.map((row) => row.hash), firstSeen: at })
  } else {
    known.firstSeen = earliest(known.firstSeen, at)
  }

  const agentId = str(entry.agentId) ?? ''
  const key = `${sessionId}\u0000${agentId}\u0000${shapeHash}`
  const seen = rows.sessionShapes.get(key)
  if (seen === undefined) rows.sessionShapes.set(key, { sessionId, agentId, shapeHash, firstSeen: at, lastSeen: at })
  else {
    seen.firstSeen = earliest(seen.firstSeen, at)
    seen.lastSeen = seen.lastSeen === null || (at !== null && at > seen.lastSeen) ? at : seen.lastSeen
  }
}

function block(kind: BlockKind, item: unknown): PromptBlockRow {
  const object = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {}
  const text = kind === 'system' && typeof object.text === 'string' ? object.text : JSON.stringify(item)
  return {
    hash: blockHash(kind, text),
    kind,
    name: kind === 'tool' ? str(object.name) : null,
    deferred: kind === 'tool' && object.defer_loading === true,
    chars: text.length,
    text,
  }
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const earliest = (known: string | null, next: string | null): string | null => (known === null || (next !== null && next < known) ? next : known)

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
