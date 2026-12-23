import { renameSync, rmSync, statSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { hasTable } from './db-v2.js'
import { databaseFile } from './home.js'

/**
 * The copy of an account's `opencode.db` made before OpenCode 2 first runs in its folder (BTN-2329): that run moves the
 * database by itself and there is no way back. The name is not `opencode.db`, the only one the feed and Tally read.
 */
export function copyFile(dir: string): string {
  return `${databaseFile(dir)}.1x`
}

/** The first run may still be moving the database, table by table: a copy this young is the one to keep. */
const MOVE_MS = 5 * 60_000
/** The whole database in one step: with more of them a write of a running 1.x turn starts the copy again. */
const ALL_PAGES = 0x7fffffff
const BUSY_MS = 10_000

const copying = new Map<string, Promise<void>>()

/** Makes the copy if OpenCode 2 has not moved the folder's database yet; throws when it could not. */
export function copyBeforeMove(dir: string): Promise<void> {
  const running = copying.get(dir)
  if (running !== undefined) return running
  const copy = copied(dir).finally(() => copying.delete(dir))
  copying.set(dir, copy)
  return copy
}

async function copied(dir: string): Promise<void> {
  const db = unmoved(dir)
  if (db === undefined) return
  const partial = `${copyFile(dir)}.partial`
  try {
    await rm(partial, { force: true })
    await process.getBuiltinModule('node:sqlite').backup(db, partial, { rate: ALL_PAGES })
    await rename(partial, copyFile(dir))
  } finally {
    db.close()
    await rm(partial, { force: true }).catch(() => {})
  }
}

/** `copyBeforeMove` for a caller that cannot wait (`Agent.login`): it blocks for the copy, about a second per 700 MB. */
export function copyBeforeMoveNow(dir: string): void {
  const db = unmoved(dir)
  if (db === undefined) return
  const partial = `${copyFile(dir)}.now.partial`
  try {
    rmSync(partial, { force: true })
    db.prepare('vacuum into ?').run(partial)
    renameSync(partial, copyFile(dir))
  } finally {
    db.close()
    rmSync(partial, { force: true })
  }
}

/** The folder's open database when only 1.x has used it and it has no fresh copy. */
function unmoved(dir: string): DatabaseSync | undefined {
  const file = databaseFile(dir)
  if (statSync(file, { throwIfNoEntry: false }) === undefined) return undefined
  const copy = statSync(copyFile(dir), { throwIfNoEntry: false })
  if (copy !== undefined && Date.now() - copy.mtimeMs < MOVE_MS) return undefined
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true, timeout: BUSY_MS })
  try {
    if (hasTable(db, 'session') && !hasTable(db, 'session_v2')) return db
  } catch (error) {
    db.close()
    throw error
  }
  db.close()
  return undefined
}
