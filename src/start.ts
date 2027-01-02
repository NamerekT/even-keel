import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { KeyTries } from './access/key-tries.js'
import { ensureOwner } from './access/store.js'
import { listenOf, mcpPortOf } from './config.js'
import { armHeapSnapshot } from './diagnostics/heap-snapshot.js'
import { startDiagnostics } from './diagnostics/start-watch.js'
import { logFatalErrors } from './diagnostics/stop.js'
import { fetchOverHttp1 } from './fetch-dispatcher.js'
import { guardHosts, guardToken } from './guard.js'
import { configPath, home, loadEnv, root, source, stateDirOf } from './locations.js'
import { causeLine, englishOf, noticeWithCause, sameNotice, type Notice } from './notice/notice.js'
import { holdGatewayPort, releaseHeldPort } from './packages/held-port.js'
import { createBlockedServer } from './server.js'
import { joinedHub, machineOnly, waitForJoin } from './service/machine-process.js'
import { prepareSettings } from './settings/import.js'
import { upgradeStorage } from './storage/migrations.js'
import { DatabaseHeldError, keepDatabase, keptDatabase } from './storage/owner.js'
import { noteMove, writeEnvValues } from './storage/move.js'
import { blockedStorage } from './storage/move-blocked.js'
import { stateDbSettings } from './storage/postgres-client.js'
import { MoveFailedError } from './storage/postgres-open.js'
import { dropStateValue } from './storage/service-state.js'
import { startWithStorageRetry, type BlockedPage } from './storage/startup.js'
import { IMPORTED_SUFFIX, prepareDatabase } from './storage/state-files.js'
import { saveRowsBeforeSteps } from './storage/saved-rows.js'
import { compactDatabase } from './storage/vacuum.js'

// The storage is brought to the current schema before the service reads any of it; when it cannot be, the service
// starts nothing and writes nothing, and the page shows why.
logFatalErrors()
fetchOverHttp1()
loadEnv()
await startDiagnostics(join(home, 'logs'), line => console.log(line))
await armHeapSnapshot({ cwd: process.cwd(), logsDir: join(home, 'logs'), env: process.env, log: line => console.log(line) })
const modulesMs = performance.now()
// A machine's container never starts as a hub before its join (BTN-1440).
if (machineOnly(process.env)) await waitForJoin(stateDirOf(), { log: (line) => console.log(line) })
// Sessions' CLIs reach the gateway again within seconds of a restart, not after the whole start (BTN-1544).
holdGatewayPortOf(process.env)
// A machine of a hub elsewhere has no state database and no page (BTN-1247): `join` made it one.
const ready = joinedHub(stateDirOf()) ? (await import('./machine-service.js'), false) : await startWithStorageRetry({
  prepare: async () => {
    upgradeStorage({ configFile: configPath(), stateDir: stateDirOf(), log: (line) => console.log(line) })
    const log = (line: string) => console.log(line)
    const settings = stateDbSettings(process.env)
    const server = settings === null ? null : { settings, fenced: leaveDatabase }
    const prepared = (to: typeof server) => prepareDatabase({ stateDir: stateDirOf(), log, beforeSteps: saveRowsBeforeSteps(stateDirOf(), log), server: to })
    const database = await prepared(server).catch(async (error: unknown) => {
      if (!(error instanceof MoveFailedError)) throw error
      // The page's move failed: the service runs on the folder as before, and the next start does not try again.
      console.error(`${englishOf(noticeWithCause(error))}; EVEN_KEEL_DB_HOST is removed from .env`)
      writeEnvValues(join(home, '.env'), process.env, { EVEN_KEEL_DB_HOST: null })
      const local = await prepared(null)
      await dropStateValue(local.db, 'storage.moveTo')
      noteMove(error.notice)
      return local
    })
    keepDatabase(database)
    await compactDatabase(database.db, (line) => console.log(line))
    await prepareSettings({ db: database.db, file: configPath(), log: (line) => console.log(line) })
    await ensureOwner(database.db)
  },
  blocked: serveBlocked,
  log: (line) => console.log(line),
})

const storageMs = performance.now()
if (ready) {
  await import('./service.js')
  const ms = (value: number) => `${(value / 1000).toFixed(1)} s`
  console.log(`start: modules ${ms(modulesMs)}, storage ${ms(storageMs - modulesMs)}, service ${ms(performance.now() - storageMs)}`)
}
// The gateway took the port as the service started; a hold still here (another port in `.env` by now) waits for nothing.
await releaseHeldPort()

/** Another Even Keel has the Postgres now: what this one remembers is stale. Started again, it waits like any second one. */
function leaveDatabase(error: Error): void {
  console.error(`${error.message}. This Even Keel exits; started again, it waits until the database is free`)
  process.exit(1)
}

function holdGatewayPortOf(env: NodeJS.ProcessEnv): void {
  try {
    holdGatewayPort(mcpPortOf(env))
  } catch {
    // A bad EVEN_KEEL_MCP_PORT is the service's to report as it starts.
  }
}

async function serveBlocked(error: unknown, retry: () => void): Promise<BlockedPage> {
  await releaseHeldPort()
  const logBlocked = (error: unknown) => {
    console.error(`${englishOf(noticeWithCause(error))}. The service started nothing and wrote nothing; it serves the page only`)
    const cause = causeLine(error)
    if (cause !== undefined) console.error(cause)
  }
  logBlocked(error)
  const listen = listenOf(process.env)
  const token = guardToken(process.env, listen.host)
  const hosts = guardHosts(listen.host, await allowedHosts(configPath()))
  const keyTries = new KeyTries()
  const { readRecord, RESULT_FILE } = await import('./updates/runner.js')
  const { shownReason } = await import('./updates/blocked-reason.js')
  const { installed } = await import('./updates/watcher.js')
  const recordFile = join(home, RESULT_FILE)
  const current = installed(root).version
  const shownOf = (reason: Notice) => shownReason(reason, readRecord(recordFile), current, source)
  const reason = noticeWithCause(error)
  const envFile = loadEnv()
  const storage = blockedStorage({ stateDir: stateDirOf(), envFile: join(home, '.env'), env: process.env, outer: (name) => envFile.isOuter(name), reason: () => deps.reason, retry })
  const deps = { guard: () => ({ hosts, token, keyTries }), publicDir: join(root, 'dist', 'web'), reason, shown: shownOf(reason), tried: undefined as string | undefined, storage }
  const server = createBlockedServer(deps)
  // A rollback that brought this version back writes its outcome up to two minutes after this start (BTN-2019).
  const reshow = () => {
    const shown = shownOf(deps.reason)
    if (sameNotice(shown, deps.shown)) return
    deps.shown = shown
    server.closeAllConnections()
  }
  watchFile(recordFile, { interval: 2_000 }, reshow)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(listen.port, listen.host, () => {
      server.removeListener('error', reject)
      console.log(`even-keel listening on http://${listen.host}:${listen.port}, blocked`)
      resolve()
    })
  })
  return {
    update: (error, asked) => {
      const reason = noticeWithCause(error)
      const same = sameNotice(reason, deps.reason)
      if (asked) deps.tried = new Date().toISOString()
      else if (same) return
      deps.reason = reason
      deps.shown = shownOf(reason)
      if (!same && !(error instanceof DatabaseHeldError)) logBlocked(error)
      server.closeAllConnections()
    },
    close: () => new Promise<void>((resolve, reject) => {
      unwatchFile(recordFile, reshow)
      server.close((error) => error === undefined ? resolve() : reject(error))
      server.closeAllConnections()
    }),
  }
}

/**
 * `allowedHosts` as far as it can be read, so that the blocked page opens where the service's page did: from the
 * database when it opened, else from the config file not imported yet or the one kept after the import. Any of them
 * may be from a newer Even Keel or broken.
 */
async function allowedHosts(file: string): Promise<string[]> {
  const hostsOf = (value: unknown) => (Array.isArray(value) ? value.filter((host): host is string => typeof host === 'string') : [])
  try {
    const { rows } = await keptDatabase().db.query<{ value: string }>("select value from setting_values where key = 'allowedHosts' and project_id is null")
    if (rows[0] !== undefined) return hostsOf(JSON.parse(rows[0].value))
  } catch {
    // No database, or not of this version: the files below.
  }
  for (const each of [file, `${file}${IMPORTED_SUFFIX}`]) {
    try {
      return hostsOf((JSON.parse(readFileSync(each, 'utf8')) as { allowedHosts?: unknown }).allowedHosts)
    } catch {
      // Missing or broken: the next one.
    }
  }
  return []
}
