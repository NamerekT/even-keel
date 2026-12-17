import { fail, type Notice } from '../notice/notice.js'
import type { BlockedStorage } from '../server.js'
import { stateDbFields, stateDbValues, writeEnvValues } from './move.js'
import { databaseDirOf, databaseExists } from './owner.js'
import { folderValue } from './postgres-open.js'

/** The reasons of a start blocked on the Postgres of `EVEN_KEEL_DB_*` that the form may fix. */
const ON_SERVER = /^storage\.(server[A-Z]\w*|notTransferred)$/

/**
 * The form of the page blocked on its database (BTN-2163): a fix of the address or the password, or the way back to the
 * folder while its state was never moved out. Either one writes `.env` and the environment and wakes the start's retry.
 */
export function blockedStorage(deps: {
  stateDir: string
  envFile: string
  env: NodeJS.ProcessEnv
  /** Set from outside `.env`: the form cannot change it. */
  outer: (name: string) => boolean
  reason: () => Notice
  retry: () => void
}): BlockedStorage {
  const dir = databaseDirOf(deps.stateDir)
  /** `undefined` — the folder has no database; else where its state went, `null` for nowhere. */
  const movedTo = async (): Promise<string | null | undefined> => {
    if (!databaseExists(dir)) return undefined
    const value = await folderValue(dir, 'storage.movedTo')
    return typeof value === 'string' ? value : null
  }
  const writable = (name: string) => {
    if (deps.outer(name)) throw fail('secrets.outer', { name })
  }
  return {
    view: async () => {
      if (!ON_SERVER.test(deps.reason().code)) return null
      const back = await movedTo().then((moved) => moved === null, () => false)
      return { fields: stateDbFields(deps.env), back }
    },
    change: async (body) => {
      writable('EVEN_KEEL_DB_HOST')
      if (body.mode === 'server') {
        const values = stateDbValues(body.server, deps.env)
        for (const name of Object.keys(values)) writable(name)
        writeEnvValues(deps.envFile, deps.env, values)
      } else {
        const moved = await movedTo()
        if (moved === undefined) throw fail('storage.backByHand', {})
        if (moved !== null) throw fail('storage.backAfterMove', { server: moved })
        writeEnvValues(deps.envFile, deps.env, { EVEN_KEEL_DB_HOST: null })
      }
      deps.retry()
    },
  }
}
