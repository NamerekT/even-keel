import { isWebOrigin } from '../browser/sites.js'
import { errorReason } from '../error-reason.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { AskedSecretsControl } from '../server-control.js'
import { LateAnswers } from '../secret-requests/late.js'
import { SecretRequests } from '../secret-requests/requests.js'
import type { SecretUseDeps } from '../secret-requests/use.js'
import type { ServiceContext } from '../service.js'
import { projectLabel } from '../config.js'

/** The log's line of a secret handed to a session: its name, never its value. */
export const secretUsed = (ctx: Pick<ServiceContext, 'configStore'>, log: (line: string) => void): SecretUseDeps['used'] => (owner, name, origin) =>
  log(`secrets: ${name} of ${projectLabel(ctx.configStore.current, owner.project)} used by ${owner.task === null ? `chat ${owner.chat}` : owner.task}${origin === undefined ? '' : ` in a tab on ${origin}`}`)

type SecretsContext = Pick<ServiceContext, 'configStore' | 'keptSecrets' | 'machineLink' | 'packages' | 'projectChats' | 'stateChanged'>

/**
 * The hub's open secret requests (BTN-2075, `docs/sessions/secrets.md`): a given value goes into the kept secrets, a
 * package's key (BTN-2076) into the project's key pool, where the gateway takes it at the next request.
 */
export function wireSecretRequests(ctx: SecretsContext): SecretRequests {
  return new SecretRequests({
    unattended: () => ctx.configStore.current.unattended,
    available: (caller) => ctx.keptSecrets.available(caller),
    keep: async (card, field, value, scope) => {
      const { name } = field
      const bound = card.package === undefined || field.key === undefined ? undefined : { package: card.package, key: field.key }
      const facts = { ...bound, ...(field.label === undefined ? {} : { label: field.label }), service: card.service }
      await ctx.keptSecrets.put(card.project, name, value, scope, card.chat ?? card.task, new Date().toISOString(), facts)
      if (bound === undefined) return
      console.log(`secrets: ${name} is the key ${bound.key} of the package ${bound.package} in ${projectLabel(ctx.configStore.current, card.project)}`)
      ctx.packages.retryProbes()
    },
    // A machine elsewhere learns only from the hub's brief that the server is the hub's now (BTN-2860); the hub's own
    // has the key at once, and one off the link is not waited for.
    reach: async (card) => {
      const { assignments, network, own } = ctx.machineLink
      const machine = card.chat !== null
        ? ctx.projectChats.placed().find((chat) => chat.id === card.chat)?.machine
        : assignments.machineOf(card.project, card.task!)
      if (machine == null || machine === own() || !network.connected(machine)) return
      await network.brief(machine)
    },
    changed: () => ctx.stateChanged(),
    log: (line) => console.log(line),
  })
}

type LateContext = Pick<ServiceContext, 'dispatcher' | 'machineLink' | 'projectChats' | 'secretRequests'>

/** How often the late answers look at their sessions. */
const LATE_CHECK_MS = 1_000

/**
 * Goes on with a session whose turn ended before its secret request was answered (BTN-2401, invariant 1, exception 6):
 * a task's as the user's answer goes, kept for a skipped task's turn too, a project chat's as its message.
 */
export function wireLateAnswers(ctx: LateContext, midTurn: (owner: string) => boolean): LateAnswers {
  const late = new LateAnswers({
    session: (owner) => ctx.machineLink.sessions.liveView(owner),
    midTurn,
    catchUp: async () => ctx.machineLink.port.catchUp?.(true),
    unclaimed: (id) => ctx.secretRequests.unclaimed(id),
    taken: (id) => ctx.secretRequests.taken(id),
    goOn: async ({ caller }, sessionId, prompt) => {
      const { chat, task, project } = caller
      const failed = (error: unknown): boolean => {
        console.warn(`secrets: the session ${sessionId} did not go on: ${errorReason(error)}`)
        return false
      }
      if (chat !== null) {
        // A refusal has a notice and is tried again; anything else is a failed delivery.
        return ctx.projectChats.secretAnswered(chat, sessionId, prompt).catch((error: unknown) => {
          if (error instanceof NoticeError) throw error
          return failed(error)
        })
      }
      if (task === null) return false
      // Throws at once when the answer is refused for now; its delivery fails later.
      return ctx.dispatcher.answer(project, task, sessionId, null, prompt, { text: '', files: [] }).catch(failed)
    },
    log: (line) => console.log(line),
  })
  ctx.secretRequests.onAnswer = (answer) => void late.answered(answer)
  setInterval(() => void late.check(), LATE_CHECK_MS).unref()
  return late
}

/** The page's commands on the secrets: the log names a secret and its project, never a value. */
export function askedSecretsControl(ctx: SecretsContext & Pick<ServiceContext, 'secretRequests'>): AskedSecretsControl {
  const label = (project: string) => projectLabel(ctx.configStore.current, project)
  return {
    give: (id, values, forProject) => ctx.secretRequests.give(id, values, forProject),
    decline: (id) => ctx.secretRequests.decline(id),
    replace: async (project, name, value) => {
      if (!(await ctx.keptSecrets.replace(project, name, value, new Date().toISOString()))) throw fail('askedSecret.unknown', { name })
      console.log(`page: the secret ${name} of ${label(project)} is replaced`)
      if (ctx.keptSecrets.bound(project, name)) ctx.packages.retryProbes()
      ctx.stateChanged()
    },
    remove: async (project, name) => {
      if (!(await ctx.keptSecrets.remove(project, name))) throw fail('askedSecret.unknown', { name })
      console.log(`page: the secret ${name} of ${label(project)} is removed`)
      ctx.stateChanged()
    },
    unbind: async (project, name, origin) => {
      if (!(await ctx.keptSecrets.unbind(project, name, origin))) return
      console.log(`page: the secret ${name} of ${label(project)} is no longer typed on ${origin}`)
      ctx.stateChanged()
    },
  }
}

/** The person's yes to a tab that is to type the secret on the origin (BTN-2210, `docs/browser/secrets.md`). */
export async function bindSecret(ctx: Pick<ServiceContext, 'configStore' | 'keptSecrets' | 'stateChanged'>, project: string, name: string, origin: string): Promise<void> {
  if (!isWebOrigin(origin)) throw fail('request.required', { field: 'origin' })
  if (!(await ctx.keptSecrets.bind(project, name, origin))) throw fail('askedSecret.unknown', { name })
  console.log(`page: the secret ${name} of ${projectLabel(ctx.configStore.current, project)} may be typed on ${origin}`)
  ctx.stateChanged()
}

type EndContext = Pick<ServiceContext, 'keptSecrets' | 'secretRequests' | 'stateChanged'>

/**
 * A chat archived or a task done: its secrets and its open requests go (`docs/sessions/secrets.md`, "Lifetime"); a
 * task's only in its project. Never throws: a failed delete is a line in the log, the rows wait for the next end.
 */
export async function endSecretsOf(ctx: EndContext, scope: 'chat' | 'task', owner: string, project?: string): Promise<void> {
  ctx.secretRequests.drop(scope, owner, project)
  try {
    const gone = await ctx.keptSecrets.endOf(scope, owner, project)
    if (gone.length === 0) return
    console.log(`secrets: ${gone.map((each) => each.name).join(', ')} of ${scope} ${owner} removed with it`)
    ctx.stateChanged()
  } catch (error) {
    console.warn(`secrets: the secrets of ${scope} ${owner} are not removed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** A chat archived: a successor that goes on with it takes its secrets, else they go. */
export async function chatArchived(ctx: EndContext, chat: string, successor: string | null): Promise<void> {
  if (successor === null) return endSecretsOf(ctx, 'chat', chat)
  ctx.secretRequests.drop('chat', chat)
  try {
    const moved = await ctx.keptSecrets.carry(chat, successor)
    if (moved.length > 0) console.log(`secrets: ${moved.map((each) => each.name).join(', ')} of chat ${chat} go on with ${successor}`)
  } catch (error) {
    console.warn(`secrets: the secrets of chat ${chat} are not handed to ${successor}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
