/**
 * Copies of the state database for a move to another machine or a rollback to v0.1 (BTN-147, BTN-198, `docs/storage.md`),
 * and the settings as a file (BTN-199):
 *
 *   npm run storage -- backup <dir>            a copy of the database and its attachments into a new folder, also while the service runs
 *   npm run storage -- backup-rows <file> <dir>  the checked copy of the rows an update saved before its schema steps, without the service
 *   npm run storage -- export <dir>            the state as the v0.1 files: chain.json, questions.json, launches.jsonl, handoffs/
 *   npm run storage -- config-export <file>    the settings and projects as a file of the config's format
 *   npm run storage -- config-import <file>    such a file in place of the settings and projects, whole
 *   npm run storage -- to-postgres             the state of the folder into the empty Postgres of `EVEN_KEEL_DB_*` (BTN-2161)
 *
 * The database is the one of `EVEN_KEEL_STATE_DIR` (`state/` of the checkout by default), through the running service
 * when there is one, or the Postgres of `EVEN_KEEL_DB_*` when they are set; a running service applies an imported file
 * at once. Only `config-import` and `to-postgres` write, the latter never to the folder.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readRawConfig } from '../src/config.js'
import { loadEnv, stateDirOf } from '../src/locations.js'
import { englishOf, NoticeError, noticeOf } from '../src/notice/notice.js'
import { exportConfig, importConfig } from '../src/settings/import.js'
import { writeAtomic } from '../src/storage/atomic.js'
import { backupDatabase } from '../src/storage/copy.js'
import { databaseDirOf, filesDirOf, memoryDirOf, readStateDatabase } from '../src/storage/owner.js'
import { serverName, stateDbSettings, type ServerSettings } from '../src/storage/postgres-client.js'
import { transferToServer } from '../src/storage/postgres-open.js'
import { closeToOwner } from '../src/storage/private.js'
import { copyOfSaved } from '../src/storage/saved-rows.js'
import { exportState, STATE_FILES } from '../src/storage/state-files.js'

const COMMANDS = ['backup', 'backup-rows', 'export', 'config-export', 'config-import', 'to-postgres'] as const
const USAGE = `usage: npm run storage -- backup <dir> | backup-rows <file> <dir> | export <dir> | config-export <file> | config-import <file> | to-postgres`

async function main(): Promise<void> {
  const [command, target, second] = process.argv.slice(2) as [(typeof COMMANDS)[number], string | undefined, string | undefined]
  if (!COMMANDS.includes(command) || (target === undefined) !== (command === 'to-postgres') || (second === undefined) !== (command !== 'backup-rows')) throw new Error(USAGE)
  loadEnv()
  if (command === 'backup-rows') return backupRows(given(target!), given(second!))
  const settings = stateDbSettings(process.env)
  if (target === undefined) return toPostgres(settings)
  const dir = databaseDirOf(stateDirOf())
  const source = settings === null ? dir : serverName(settings)
  const path = given(target)
  // Read before the database is opened: a file that does not parse changes nothing.
  const raw = command === 'config-import' ? readRawConfig(path) : undefined
  if (command === 'config-export' && existsSync(path)) throw new Error(`storage: ${path} exists; give a new file`)
  if (command === 'export') {
    const taken = Object.values(STATE_FILES).filter((name) => existsSync(join(path, name)))
    if (taken.length > 0) throw new Error(`storage: ${taken.join(', ')} already in ${path}; give an empty folder`)
  }
  const reader = await readStateDatabase(stateDirOf())
  if (reader === undefined) throw new Error(`storage: there is no database in ${source}; start the service once to make it`)
  try {
    if (command === 'backup') {
      await backupDatabase(reader.db, path, filesDirOf(dir), memoryDirOf(dir))
      console.log(`storage: copied ${source} to ${path}`)
      warnOpen(path, closeToOwner(path))
    } else if (command === 'export') {
      const open = await exportState(reader.db, path)
      console.log(`storage: exported ${source} to ${path}`)
      warnOpen(path, open)
    } else if (command === 'config-export') {
      writeAtomic(path, await exportConfig(reader.db))
      console.log(`storage: wrote the settings of ${source} to ${path}`)
    } else {
      const { records, rows, cut } = await importConfig(reader.db, raw)
      for (const line of cut) console.log(`storage: ${line}`)
      console.log(`storage: ${path} is now the settings of ${source}: ${records.length} projects, ${rows.length} settings; a running service applies them within seconds`)
    }
  } finally {
    await reader.close()
  }
}

/** A path of the command line, from the folder the command was typed in. */
const given = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path)

/** A copy holds the keys in the clear: said when it could not be closed to its owner. */
function warnOpen(path: string, open: string | null): void {
  if (open !== null) console.log(`storage: ${path} stays readable by other users: ${open}`)
}

/** Opens no database: the new version may not start, or its Postgres may be away. */
async function backupRows(file: string, dir: string): Promise<void> {
  const check = await copyOfSaved(file, dir, stateDirOf())
  const lost = check.removed === undefined ? '' : `; no file for the attachments ${check.removed.join(', ')}`
  console.log(`storage: made a checked copy of ${file} in ${dir}: schema ${check.version}, ${Object.keys(check.tables).length} tables, ${check.files} files${lost}`)
  warnOpen(dir, closeToOwner(dir))
}

async function toPostgres(settings: ServerSettings | null): Promise<void> {
  if (settings === null) throw new Error('storage: set EVEN_KEEL_DB_HOST, EVEN_KEEL_DB_NAME and EVEN_KEEL_DB_PASSWORD in .env first')
  const { server, tables } = await transferToServer({ stateDir: stateDirOf(), settings, log: (line) => console.log(line) })
  const rows = Object.values(tables).reduce((sum, count) => sum + count, 0)
  console.log(`storage: moved ${rows} rows of ${Object.keys(tables).length} tables to ${server}; the folder stays as it was, with the attachments and the memory still in use`)
}

try {
  await main()
} catch (error) {
  console.error(error instanceof NoticeError ? englishOf(noticeOf(error)) : (error as Error).message)
  process.exitCode = 1
}
