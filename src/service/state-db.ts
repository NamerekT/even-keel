import { fail } from '../notice/notice.js'
import type { ServiceContext } from '../service.js'
import type { Queryable } from '../storage/database.js'
import type { StateDbForm } from '../storage/move-model.js'
import { formSettings, stateDbValues } from '../storage/move.js'
import { connectServer, endQuietly, serverName, ServerSession, type ServerSettings } from '../storage/postgres-client.js'
import { serverVersion } from '../storage/postgres-read.js'
import { dropStateValue, setStateValue, stateValue } from '../storage/service-state.js'

// The "State database" settings of a running hub (BTN-2163): the move into a Postgres at the next start, or a new
// address or password of the Postgres it runs on. `docs/storage/postgres.md`, "From the page".

export interface StateDbControl {
  /** Checks the database, then writes `.env` and restarts the service. */
  server(form: StateDbForm): Promise<void>
  /** Back to the database in the folder: by hand only, its copy is stale since the move. */
  local(): Promise<void>
}

export interface StateDbDeps {
  /** The state database the service runs on. */
  db: Queryable
  /** It is a Postgres of `EVEN_KEEL_DB_*`, not the folder's. */
  onServer: boolean
  env: NodeJS.ProcessEnv
  secrets: { update(values: Record<string, string>): void }
  updater: { canRestart(): boolean; running(): boolean; restart(): Promise<void> }
  log: (line: string) => void
}

/** What the server's database is: its schema version and, when it is Even Keel's, its owner. */
async function probe(settings: ServerSettings): Promise<{ version: number; owner: unknown }> {
  const server = serverName(settings)
  const client = await connectServer(settings, 'even-keel check')
  const session = new ServerSession()
  const db: Queryable = { query: (sql, params) => session.query(client, sql, params) }
  try {
    const version = await serverVersion(db, server)
    return { version, owner: version === 0 ? undefined : await stateValue(db, 'storage.owner') }
  } finally {
    await endQuietly(client)
  }
}

export function stateDbControl(deps: StateDbDeps): StateDbControl {
  return {
    server: async (form) => {
      const values = stateDbValues(form, deps.env)
      const settings = formSettings(values)
      const server = serverName(settings)
      const { version, owner } = await probe(settings)
      if (!deps.updater.canRestart()) throw fail('storage.moveNoRestart', {})
      if (deps.updater.running()) throw fail('updates.running', {})
      if (deps.onServer) {
        if (version === 0 || owner !== (await stateValue(deps.db, 'storage.owner'))) throw fail('storage.otherServer', { server })
        const changed = Object.fromEntries(Object.entries(values).filter(([name, value]) => deps.env[name] !== value))
        if (Object.keys(changed).length === 0) return
        deps.secrets.update(changed)
        deps.log(`page: the state database's ${Object.keys(changed).join(', ')} changed; restarting`)
      } else {
        if (version !== 0) throw fail('storage.serverNotEmpty', { server })
        // The start after the restart moves the folder only when this mark names the server of `.env`.
        await setStateValue(deps.db, 'storage.moveTo', server)
        try {
          deps.secrets.update(values)
        } catch (error) {
          await dropStateValue(deps.db, 'storage.moveTo')
          throw error
        }
        deps.log(`page: the state moves into ${server} at the restart`)
      }
      await deps.updater.restart()
    },
    local: async () => {
      throw fail('storage.backByHand', {})
    },
  }
}

/** The control over the service's own database and update process. */
export const stateDbOf = (ctx: Pick<ServiceContext, 'db' | 'stateDb' | 'secrets' | 'updater'>): StateDbControl =>
  stateDbControl({
    db: ctx.db,
    onServer: ctx.stateDb.link !== undefined,
    env: process.env,
    secrets: ctx.secrets,
    updater: ctx.updater,
    log: (line) => console.log(line),
  })
