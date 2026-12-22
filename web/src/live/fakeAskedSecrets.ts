import type { SecretOutcome } from '../../../src/secret-requests/outcome.js'
import type { SecretField, SecretRequestCard } from '../../../src/secret-requests/requests.js'
import type { FeedLine } from '../../../src/sessions/feed.js'
import type { KeptSecretView } from '../../../src/secret-requests/store.js'
import type { EvenKeelState } from '../../../src/state.js'
import { waitingChatId } from './fakeChats.js'

const PROJECT = 'ABC'

/**
 * `?asked=chat|task|login|replace` (BTN-2075): a secret request over the waiting chat's field or ABC-5's, and project ABC's
 * kept secrets in its settings, one of each lifetime. `login` — a request of two fields, a visible login and a hidden
 * password (BTN-2155); `replace` — of a new value for the project's secret, the switch on (BTN-2190).
 */
export function withAskedSecrets(state: EvenKeelState, mode: string | null): EvenKeelState {
  const now = Date.now()
  const fields: SecretField[] =
    mode === 'login'
      ? [{ name: 'sentry-login', label: 'Login', mask: false }, { name: 'sentry-password', label: 'Password', mask: true }]
      : [{ name: 'SENTRY_AUTH_TOKEN', mask: true }]
  const card: SecretRequestCard = {
    id: 'secret-1',
    project: PROJECT,
    task: mode === 'task' ? 'ABC-5' : null,
    chat: mode === 'task' ? null : waitingChatId(PROJECT),
    fields,
    why: "To read the stack traces of last night's crash reports and find which release brought the error.",
    service: 'Sentry',
    since: new Date(now - 40_000).toISOString(),
    ...(mode === 'replace' ? { forProject: true } : {}),
  }
  const kept: KeptSecretView[] = [
    { name: 'NPM_TOKEN', scope: 'project', owner: null, createdAt: new Date(now - 9 * 86_400_000).toISOString(), label: 'Access token with publish rights', service: 'registry.npmjs.org' },
    { name: 'SHOP_PASSWORD', scope: 'project', owner: null, createdAt: new Date(now - 4 * 86_400_000).toISOString(), service: 'shop.example.com', origins: ['https://shop.example.com', 'https://customer-portal.staging.shop.example.com:8443', 'http://127.0.0.1:3000'] },
    { name: 'STAGING_DB_PASSWORD', scope: 'task', owner: 'ABC-3', createdAt: new Date(now - 2 * 3_600_000).toISOString(), service: 'https://staging-db.example.com/projects/example-project/databases/orders-replica' },
    { name: 'EXAMPLE_API_KEY', scope: 'chat', owner: waitingChatId(PROJECT), createdAt: new Date(now - 25 * 60_000).toISOString() },
  ]
  return { ...state, secretRequests: [card], keptSecrets: { [PROJECT]: kept } }
}

/** The feed's `secret_request` lines under `?asked=`, one of each outcome. */
export function fakeSecretLines(): FeedLine[] {
  const tool = 'mcp__plugin_secrets_secrets__secret_request'
  const outcomes: SecretOutcome[] = ['given', 'declined', 'unattended', 'kept', 'similar', 'waiting']
  return outcomes.map((outcome, index) => ({
    at: new Date(Date.now() - (outcomes.length - index) * 20_000).toISOString(),
    kind: 'tool',
    text: `${tool} SENTRY_AUTH_TOKEN`,
    name: tool,
    tool: `fake-secret-${index}`,
    secret: { name: index === 1 ? 'GITHUB_TOKEN' : 'SENTRY_AUTH_TOKEN', outcome },
  }))
}

/** `secret/give`, `secret/decline`, `secret/replace`, `secret/unbind` and `secret/remove` in the fake; a value is dropped at once. */
export function fakeAskedSecretCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (!name.startsWith('secret/')) return null
  const requests = state.secretRequests ?? []
  const kept = state.keptSecrets ?? {}
  if (name === 'secret/give' || name === 'secret/decline') {
    const card = requests.find((each) => each.id === body.id)
    const rest = requests.filter((each) => each.id !== body.id)
    if (card === undefined || name === 'secret/decline') return { ...state, secretRequests: rest }
    const scope = body.forProject === true ? 'project' : card.chat !== null ? 'chat' : 'task'
    const values = (typeof body.values === 'object' && body.values !== null ? body.values : {}) as Record<string, unknown>
    const given = card.fields.filter((field) => values[field.name] !== undefined && values[field.name] !== '')
    const entries: KeptSecretView[] = given.map((field) => ({ name: field.name, scope, owner: scope === 'project' ? null : (card.chat ?? card.task), createdAt: new Date().toISOString(), ...(field.label === undefined ? {} : { label: field.label }), service: card.service }))
    const list = (kept[card.project] ?? []).filter((each) => !given.some((field) => field.name === each.name))
    return { ...state, secretRequests: rest, keptSecrets: { ...kept, [card.project]: [...list, ...entries] } }
  }
  const project = String(body.project)
  const list = kept[project] ?? []
  if (name === 'secret/remove') return { ...state, keptSecrets: { ...kept, [project]: list.filter((each) => each.name !== body.name) } }
  if (name === 'secret/unbind') {
    const without = ({ origins = [], ...rest }: KeptSecretView): KeptSecretView => {
      const left = origins.filter((each) => each !== body.origin)
      return left.length === 0 ? rest : { ...rest, origins: left }
    }
    return { ...state, keptSecrets: { ...kept, [project]: list.map((each) => (each.name === body.name ? without(each) : each)) } }
  }
  if (name === 'secret/replace') return { ...state, keptSecrets: { ...kept, [project]: list.map((each) => (each.name === body.name ? { ...each, createdAt: new Date().toISOString() } : each)) } }
  return null
}
