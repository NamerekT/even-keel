import { gatewayName, type SetChange } from '../agent/contract.js'
import { CLAUDE } from '../claude/name.js'
import { errorReason } from '../error-reason.js'
import type { SessionPackagesView, SessionView } from '../state.js'
import type { SessionPackages } from './launch.js'
import type { Packages } from './service.js'
import type { Started, StartedPackages } from './started.js'

type Session = Pick<SessionView, 'sessionId' | 'task' | 'agent'>

export interface LiveApplyDeps {
  started: StartedPackages
  /** The task the launch journal names the session's, for one started by a version that kept no record of its set. */
  runOf: (sessionId: string) => { project: string; task: string } | undefined
  packages: Pick<Packages, 'setNow' | 'joinSet' | 'announce' | 'failing' | 'pinnedNames'>
  /** The sessions alive now. */
  live: () => readonly Session[]
  /** `Agent.change` of the session's agent; `null` — it cannot change a set in the live session. */
  change: (session: Session, change: SetChange) => Promise<{ errors: Record<string, string> } | null>
  /** What the page shows of a session changed. */
  changed: () => void
  log: (line: string) => void
}

/** How the set a session is to have differs from the one it works with; skills and hooks alone are no `mcp`. */
interface Difference {
  held: Started
  now: SessionPackages
  /** Packages with servers. */
  mcp: { added: string[]; gone: string[] }
  /** Packages with a plugin the session has not loaded. */
  plugins: string[]
}

/**
 * Changes the packages of the live sessions as the user switches them (BTN-2319, `docs/packages/gateway.md`): a Claude
 * session through the SDK at once, a `--bg` one through the gateway's `LiveSet` where its servers have a stream, else
 * with the user's next message (`pending`). The other agents take the current set at every turn by themselves.
 * Invariant 1, exception 17: nothing is stopped and nothing is said to the session.
 */
export class LiveApply {
  private readonly queues = new Map<string, Promise<void>>()
  /** The set each session's last failed change was for: tried again for another set or at the user's message, not at every state change. */
  private readonly refused = new Map<string, string>()
  private sweeping = false

  constructor(private readonly deps: LiveApplyDeps) {}

  /** Something about the packages changed: every live session is brought to its set, soon. */
  sweep(): void {
    if (this.sweeping) return
    this.sweeping = true
    setImmediate(() => {
      this.sweeping = false
      for (const session of this.deps.live()) void this.queue(session, false)
    })
  }

  /** Brings the live sessions of the task or chat to its set now; `again` — a change that failed is tried again. */
  async apply(holder: string, again = false): Promise<void> {
    await Promise.all(this.deps.live().filter((each) => each.task === holder).map((each) => this.queue(each, again)))
  }

  /** Whether servers of the task's or chat's live session wait for a restart of its process. */
  pending(holder: string): boolean {
    return this.deps.live().some((each) => {
      if (each.task !== holder || each.agent !== CLAUDE) return false
      const mcp = this.differenceOf(each)?.mcp
      return mcp !== undefined && mcp.added.length + mcp.gone.length > 0
    })
  }

  /** The session's packages with MCP servers for the page; `undefined` — which it works with is not known. */
  viewOf(session: Session): SessionPackagesView | undefined {
    const difference = this.differenceOf(session)
    if (difference === undefined) return undefined
    const { held, now, mcp } = difference
    const served = (names: readonly string[]) => names.filter((name) => hasServers(now, name)).sort()
    const wanted = Object.keys(now.installs)
    const failed = [...new Set([...(held.failed ?? []).filter((name) => wanted.includes(name)), ...this.deps.packages.failing(held.project, now)])].sort()
    return {
      active: served(held.names),
      ...(mcp.added.length + mcp.gone.length > 0 && { wanted: served(wanted) }),
      ...(failed.length > 0 && { failed }),
    }
  }

  private queue(session: Session, again: boolean): Promise<void> {
    const { sessionId } = session
    const next = (this.queues.get(sessionId) ?? Promise.resolve()).then(() => this.bring(session, again))
    this.queues.set(sessionId, next)
    return next.finally(() => {
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId)
    })
  }

  private async bring(session: Session, again: boolean): Promise<void> {
    if (session.agent !== CLAUDE) return
    const difference = this.differenceOf(session)
    if (difference === undefined) return
    const { held, now, mcp, plugins } = difference
    const retried = again && (held.failed ?? []).length > 0
    if (mcp.added.length + mcp.gone.length + plugins.length === 0 && !retried) return
    const wanted = JSON.stringify(Object.entries(now.installs).sort())
    if (!again && this.refused.get(session.sessionId) === wanted) return
    try {
      this.deps.packages.joinSet(held.project, held.task, now.installs)
      const changed = await this.deps.change(session, {
        mcp: now.mcp,
        gone: mcp.gone.flatMap((name) => now.servers[name]!),
        plugins: now.plugins.filter((each) => plugins.includes(each.package)),
      })
      if (changed === null) this.announce(session, difference)
      else this.changed(session, difference, changed.errors)
      this.refused.delete(session.sessionId)
    } catch (error) {
      this.refused.set(session.sessionId, wanted)
      this.deps.log(`packages: ${held.task}: the set of the live session ${session.sessionId} did not change: ${errorReason(error)}`)
    }
  }

  private changed(session: Session, { held, now, mcp, plugins }: Difference, errors: Record<string, string>): void {
    const failed = Object.keys(now.installs).filter((name) => now.servers[name]?.some((server) => errors[gatewayName(server)] !== undefined))
    // A plugin turned off stays loaded until the process ends; its servers are gone.
    const kept = held.names.filter((name) => now.installs[name] === undefined && !mcp.gone.includes(name))
    this.deps.started.record(session.sessionId, held.project, held.task, [...Object.keys(now.installs), ...kept], failed)
    this.deps.log(`packages: ${held.task}: the live session ${session.sessionId} ${told([...new Set([...mcp.added, ...plugins])], mcp.gone)}${failed.length === 0 ? '' : `; not connected: ${JSON.stringify(errors)}`}`)
    this.deps.changed()
  }

  private announce(session: Session, { held, now, mcp }: Difference): void {
    const heard = (name: string) => this.deps.packages.announce(held.project, held.task, name, now.servers[name]!.map((each) => each.name))
    const added = mcp.added.filter(heard)
    const gone = mcp.gone.filter(heard)
    if (added.length + gone.length === 0) return
    this.deps.started.record(session.sessionId, held.project, held.task, [...held.names.filter((name) => !gone.includes(name)), ...added])
    this.deps.log(`packages: ${held.task}: the live session ${session.sessionId} ${told(added, gone)}`)
    this.deps.changed()
  }

  private differenceOf(session: Session): Difference | undefined {
    const held = this.heldBy(session.sessionId)
    if (held === undefined) return undefined
    const now = this.deps.packages.setNow(held.project, held.task, session.agent, this.deps.started.ownOf(held.task))
    const added = Object.keys(now.installs).filter((name) => !held.names.includes(name))
    const gone = held.names.filter((name) => now.installs[name] === undefined)
    return {
      held,
      now,
      mcp: { added: added.filter((name) => hasServers(now, name)), gone: gone.filter((name) => hasServers(now, name)) },
      plugins: added.filter((name) => now.plugins.some((each) => each.package === name)),
    }
  }

  /** Without a record the task's pin stands in for it, as for the mail (BTN-1506); a chat has none in the launch journal. */
  private heldBy(sessionId: string): Started | undefined {
    const known = this.deps.started.of(sessionId)
    if (known !== undefined) return known
    const run = this.deps.runOf(sessionId)
    return run === undefined ? undefined : { ...run, names: this.deps.packages.pinnedNames(run.project, run.task) }
  }
}

function hasServers({ servers }: SessionPackages, name: string): boolean {
  return (servers[name]?.length ?? 0) > 0
}

function told(added: readonly string[], gone: readonly string[]): string {
  return [...(added.length > 0 ? [`got ${added.join(', ')}`] : []), ...(gone.length > 0 ? [`lost ${gone.join(', ')}`] : [])].join(', ') || 'connected its servers again'
}
