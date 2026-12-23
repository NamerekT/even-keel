import { statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'

/**
 * OpenCode 2's sign-ins (BTN-2327, by the sources of 2.6.7): the `credential` table of the account's `opencode.db`. Its
 * first run in a folder takes `auth.json` into the table once, in the migration `IMPORTED`, and never reads the file
 * again. 1.x has the table too, empty, so only the migration tells a folder that has moved.
 */
const IMPORTED = '20260805200742_import_legacy_credentials'
/** The sign-ins of MCP servers sit in the same table: they are no account's. */
const MCP_PREFIX = 'mcp_'

export interface Credential {
  id: string
  provider: string
  /** The one OpenCode uses of its provider's. */
  active: boolean
  createdAt: number
  value: Record<string, unknown>
}

export interface CredentialTable {
  /** Every provider's credentials, its active one first. */
  credentials: Credential[]
  movedAt: number
  /** The last change of the table: `auth.json` is newer when 1.x has gone on after the move. */
  at: number
}

const kept = new Map<string, { stamp: string; table: CredentialTable | undefined }>()

/**
 * The credential table of the database `file`; `undefined` — the folder has not moved to OpenCode 2. Kept while the
 * file and its WAL stay as they were. A read that failed gives the last one: the account must not blink as signed out.
 */
export function credentialTable(file: string): CredentialTable | undefined {
  const stamp = `${stampOf(file)}\n${stampOf(`${file}-wal`)}`
  const held = kept.get(file)
  if (held?.stamp === stamp) return held.table
  if (stampOf(file) === '') {
    kept.delete(file)
    return undefined
  }
  let db: DatabaseSync | undefined
  try {
    // Loaded at the first read, as in `db.ts`, but synchronously: the callers are.
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    db = new DatabaseSync(file, { readOnly: true })
    const table = readTable(db)
    kept.set(file, { stamp, table })
    return table
  } catch {
    return held?.table
  } finally {
    db?.close()
  }
}

/** After a command of ours changed the table: a write within the clock's step may leave the stamp as it was. */
export function forgetCredentials(file: string): void {
  const held = kept.get(file)
  if (held !== undefined) kept.set(file, { ...held, stamp: 'stale' })
}

function readTable(db: DatabaseSync): CredentialTable | undefined {
  const has = (name: string) => db.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(name) !== undefined
  if (!has('migration') || !has('credential')) return undefined
  const moved = db.prepare('select time_completed as at from migration where id = ?').get(IMPORTED) as { at: number } | undefined
  if (moved === undefined) return undefined
  const rows = db
    .prepare('select id, integration_id as provider, value, time_created as createdAt, time_updated as updatedAt from credential where integration_id is not null order by active desc, time_created desc, id desc')
    .all() as unknown as { id: string; provider: string; value: string; createdAt: number; updatedAt: number }[]
  const active = new Set<string>()
  const credentials = rows
    .filter(({ provider }) => !provider.startsWith(MCP_PREFIX))
    .map(({ id, provider, value, createdAt }): Credential => {
      const first = !active.has(provider)
      active.add(provider)
      return { id, provider, active: first, createdAt, value: JSON.parse(value) as Record<string, unknown> }
    })
  return { credentials, movedAt: moved.at, at: Math.max(moved.at, ...rows.map((row) => row.updatedAt)) }
}

/** The table as 1.x's `auth.json` words it, one entry a provider, for the readers that know that form only. */
export function asAuthJson(table: CredentialTable): string {
  return JSON.stringify(Object.fromEntries(table.credentials.filter(({ active }) => active).map(({ provider, value }) => [provider, legacyEntry(value)])))
}

function legacyEntry(value: Record<string, unknown>): Record<string, unknown> {
  if (value.type === 'key') return { type: 'api', key: value.key }
  if (value.type !== 'oauth') return { type: value.type }
  const metadata = (value.metadata ?? {}) as Record<string, unknown>
  return {
    type: 'oauth',
    refresh: value.refresh,
    access: value.access,
    expires: value.expires,
    ...(typeof metadata.accountID === 'string' ? { accountId: metadata.accountID } : {}),
    // The provider refused to renew it: OpenCode 2 empties the tokens and keeps the entry (`usage.ts`).
    ...(metadata.rejected === true ? { rejected: true } : {}),
  }
}

function stampOf(file: string): string {
  const stat = statSync(file, { throwIfNoEntry: false })
  return stat === undefined ? '' : `${stat.mtimeMs} ${stat.size}`
}
