import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { StateDbForm } from '../../../src/storage/move-model.js'

const SERVER: Record<string, string> = { EVEN_KEEL_DB_HOST: 'db.example.com', EVEN_KEEL_DB_PORT: '5432', EVEN_KEEL_DB_NAME: 'even_keel', EVEN_KEEL_DB_USER: 'even_keel' }

function withVariables(state: EvenKeelState, values: Record<string, string>): EvenKeelState {
  const variables = state.secrets.variables.map((each) =>
    values[each.name] === undefined ? each : { ...each, set: true, value: each.secret ? null : values[each.name]! },
  )
  return { ...state, secrets: { ...state.secrets, variables } }
}

/** `?stateDb=server`: the hub runs on its own Postgres, `EVEN_KEEL_DB_*` set with a password (BTN-2163). */
export function withFakeStateDb(state: EvenKeelState, mode: string): EvenKeelState {
  if (mode !== 'server') return { ...state, stateDb: 'local' }
  return { ...withVariables(state, { ...SERVER, EVEN_KEEL_DB_PASSWORD: '' }), stateDb: 'server' }
}

/**
 * `storage/server`: a host with `unreachable` in it is refused as the check would; otherwise the fields go into the
 * variables and the hub comes back on the server, as after its restart. `storage/local` is always refused.
 */
export function fakeStateDbCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name === 'storage/local') throw fail('storage.backByHand', {})
  if (name !== 'storage/server') return null
  const form = body.server as StateDbForm
  const server = `${form.host}:${form.port}/${form.name}`
  if (form.host.includes('unreachable')) throw fail('storage.serverUnreachable', { server }, { detail: `connect ETIMEDOUT ${form.host}:${form.port}` })
  const values: Record<string, string> = {
    EVEN_KEEL_DB_HOST: form.host,
    EVEN_KEEL_DB_PORT: String(form.port),
    EVEN_KEEL_DB_NAME: form.name,
    EVEN_KEEL_DB_USER: form.user,
    ...(form.password !== '' && { EVEN_KEEL_DB_PASSWORD: form.password }),
  }
  return { ...withVariables(state, values), stateDb: 'server' }
}
