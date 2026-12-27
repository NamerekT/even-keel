import { hubFolderWay, machineFolderWay } from '../account/sign-in-way.js'
import { isChatName } from '../chats/model.js'
import { fail } from '../notice/notice.js'
import type { ServiceContext } from '../service.js'
import { SIGN_IN_CONTINUE, SignIns, type FolderSignIn } from '../sessions/signins.js'

type SignInsContext = Pick<ServiceContext, 'configuredProject' | 'dispatcher' | 'machineLink' | 'projectChats' | 'stateChanged'>

/** How often the waits look at their folders: the accounts panel's own poll moves what they read. */
const CHECK_MS = 1_000

/**
 * The chat's sign-in card on the hub (BTN-2024, invariant 1, exception 16): a sign-in into the session's folder on its
 * machine — the hub's own panel's "Renew", a machine elsewhere's sign-in — and the continue through the chain's answer or
 * the project chat's message.
 */
export function wireSignIns(ctx: SignInsContext): SignIns {
  const link = ctx.machineLink
  const elsewhere = (sessionId: string) => {
    const machine = link.sessionMachine(sessionId)
    return machine === undefined || machine === link.own() ? undefined : machine
  }
  const folder = (machine: string | undefined, account: string): FolderSignIn | undefined => {
    if (machine === undefined) {
      const panel = link.page.panel()
      const entry = panel?.accounts.find((each) => each.key === account)
      if (entry === undefined) return undefined
      const way = hubFolderWay(entry)
      return { signedIn: !entry.needsLogin && entry.status?.loggedIn === true, signingIn: panel?.login?.target === account && panel.login.error === null, ...(way !== undefined && { way }) }
    }
    const there = link.network.signIns().find((each) => each.machine === machine)
    const entry = there?.accounts.find((each) => each.key === account)
    if (entry === undefined) return undefined
    const way = machineFolderWay(entry, link.page.panel()?.accounts ?? [])
    return { signedIn: entry.signedIn, signingIn: there?.login?.target === account && there.login.error === null, ...(way !== undefined && { way }) }
  }
  const signIns = new SignIns({
    sessions: () => link.sessions.sessions(),
    machineOf: elsewhere,
    folder,
    login: async (machine, agent, account, method) => {
      if (machine === undefined) await link.services.account.renew(account, ...(method === undefined ? [] : [method]))
      else await link.network.login(machine, agent, account, method)
    },
    goOn: async (session, restart) => {
      if (isChatName(session.task)) return ctx.projectChats.signedIn(session.task, session.sessionId, SIGN_IN_CONTINUE, restart)
      const project = ctx.configuredProject(session.task)
      if (project === undefined) throw fail('config.unknownProject', { key: session.task })
      // The continue acts on what the session is doing now: read whole, never a fresh enough mirror.
      await link.port.catchUp?.(true)
      return ctx.dispatcher.signedIn(project, session.task, session.sessionId, SIGN_IN_CONTINUE, restart)
    },
    changed: ctx.stateChanged,
    log: (line) => console.log(line),
    now: () => new Date(),
  })
  setInterval(() => signIns.check(), CHECK_MS).unref()
  return signIns
}
