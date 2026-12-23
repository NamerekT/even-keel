import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { notice, type Notice } from '../notice/notice.js'
import { writeAtomic } from './atomic.js'
import { makeCopy, ownName, savedText, type CopyCheck } from './backup.js'
import { rowsTextOf } from './copy.js'
import { DATABASE_VERSION, refuseNewer, type BeforeSteps } from './database.js'
import { databaseDirOf, filesDirOf, memoryDirOf } from './owner.js'

// The rows of the state database saved before it takes new schema steps (BTN-2286): the start only reads and writes
// them, `Backups` makes the checked copy once the service is up. `docs/storage/backup.md`, "Before schema steps".

/** Outside the database's folder, which a restore replaces, and outside the copies' one, which rotates. */
export const savedRowsDirOf = (stateDir: string) => join(stateDir, 'before-steps')

const SAVED_NAME = /^(even-keel-auto-\d{8}-\d{6}-v(\d+))\.json$/

/** A file of saved rows that is no checked copy yet. */
export interface SavedRows {
  file: string
  /** The name its copy gets: the time the rows were read and their schema. */
  name: string
  version: number
}

/** The saved rows of the state folder, oldest first; those of a newer schema wait for the code that knows it. */
export function savedRows(stateDir: string): SavedRows[] {
  const dir = savedRowsDirOf(stateDir)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names
    .sort()
    .flatMap((each) => {
      const [, name, version] = SAVED_NAME.exec(each) ?? []
      return name === undefined ? [] : [{ file: join(dir, each), name, version: Number(version) }]
    })
    .filter(({ version }) => version <= DATABASE_VERSION)
}

let startFailure: Notice | null = null

/** The rows were not saved before the schema steps, once: the service's `Backups` shows it. */
export function takeStartFailure(): Notice | null {
  const failure = startFailure
  startFailure = null
  return failure
}

/**
 * Saves the rows of an existing database about to take new schema steps, whole and on the disk before the first step:
 * until their copy is checked they are the only trace of the old state. A failure does not stop the start. A start
 * tried again on the same rows (a step that fails) keeps the file it has.
 */
export function saveRowsBeforeSteps(stateDir: string, log: (line: string) => void, now: () => Date = () => new Date()): BeforeSteps {
  return async (db, from) => {
    const dir = savedRowsDirOf(stateDir)
    const file = join(dir, `${ownName(now(), from)}.json`)
    try {
      const started = performance.now()
      const text = savedText(from, await rowsTextOf(db))
      if (existsSync(dir)) for (const name of readdirSync(dir)) if (name.endsWith('.tmp')) rmSync(join(dir, name), { force: true })
      const same = savedRows(stateDir).find((saved) => saved.version === from && readFileSync(saved.file, 'utf8') === text)
      // The rows hold the trackers' secrets in the clear: the owner's only.
      if (same === undefined) writeAtomic(file, text, 0o600, true)
      startFailure = null
      log(`storage: the rows before the schema steps from ${from} are saved in ${same?.file ?? file} in ${Math.round(performance.now() - started)} ms; their copy is made once the service is up`)
    } catch (error) {
      log(`storage: the rows before the schema steps from ${from} are not saved in ${file}, the start goes on without a copy: ${error instanceof Error ? error.message : String(error)}`)
      startFailure = notice('storage.backupFailed', {})
    }
  }
}

/**
 * The checked copy of a file of saved rows in the new folder `dir`, without the service (`npm run storage --
 * backup-rows`): for a version that does not start after its steps. The file stays. With no database to ask, a missing
 * attachment is only named in the check.
 */
export async function copyOfSaved(file: string, dir: string, stateDir: string): Promise<CopyCheck> {
  const { version } = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }
  if (typeof version !== 'number') throw new Error(`storage: ${file} is no file of saved rows`)
  refuseNewer(file, version, DATABASE_VERSION)
  const source = databaseDirOf(stateDir)
  return makeCopy({ rows: { file }, version, dir, files: filesDirOf(source), memory: memoryDirOf(source), recorded: [] })
}
