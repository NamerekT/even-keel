import { renameSync, rmSync, statSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { AccountHome } from '../account/homes.js'
import { fail, type NoticeError } from '../notice/notice.js'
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

export function copyFailed(home: AccountHome, error: unknown): NoticeError {
  return fail('opencode.copyFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
}

/** The first command of OpenCode 2 in a folder moves its database for good: none runs before the copy is made. */
export async function copyBeforeRun(home: AccountHome, major: number): Promise<void> {
  if (major < 2) return
  await copyBeforeMove(home.dir).catch((error: unknown) => {
    throw copyFailed(home, error)
  })
}

/** Makes the copy if OpenCode 2 has not moved the folder's database yet; throws when it could not. */
export function copyBeforeMove(dir: string): Promise<void> {
  return copyDatabaseBeforeMove(databaseFile(dir))
}

/** `copyBeforeMove` of the database `file` itself: the person's own one is outside the account folders (BTN-2730). */
export function copyDatabaseBeforeMove(file: string): Promise<void> {
  const running = copying.get(file)
  if (running !== undefined) return running
  const copy = copied(file).finally(() => copying.delete(file))
  copying.set(file, copy)
  return copy
}

async function copied(file: string): Promise<void> {
  const db = unmoved(file)
  if (db === undefined) return
  const partial = `${file}.1x.partial`
  try {
    await rm(partial, { force: true })
    await process.getBuiltinModule('node:sqlite').backup(db, partial, { rate: ALL_PAGES })
    await rename(partial, `${file}.1x`)
  } finally {
    db.close()
    await rm(partial, { force: true }).catch(() => {})
  }
}

/** `copyBeforeMove` for a caller that cannot wait (`Agent.login`): it blocks for the copy, about a second per 700 MB. */
export function copyBeforeMoveNow(dir: string): void {
  const db = unmoved(databaseFile(dir))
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

/** The open database `file` when only 1.x has used it and it has no fresh copy. */
function unmoved(file: string): DatabaseSync | undefined {
  if (statSync(file, { throwIfNoEntry: false }) === undefined) return undefined
  const copy = statSync(`${file}.1x`, { throwIfNoEntry: false })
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
