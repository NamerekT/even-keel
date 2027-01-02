import { API_VERSION } from '../link/protocol.js'
import type { HubBuild, MachineAbout, MachineFollow } from '../link/view.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { SETTLE_MS } from '../updates/runner.js'

/** How often a settle looks at the machine's lanes again, as the hub's own update does. */
const SETTLE_POLL_MS = 5_000

/**
 * How a machine's build stands to the hub's (BTN-1609): `protocol` — another API of the link, which the handshake
 * refuses, so it takes no work; `build` — another commit or version on the same API, or the hub's commit with its build
 * cut off (BTN-2439): it works, its page marks it.
 */
export type BuildGap = 'protocol' | 'build' | null

export function buildGap(hub: HubBuild, about: MachineAbout): BuildGap {
  if (about.api !== undefined && about.api !== API_VERSION) return 'protocol'
  if (about.unfinished === true) return 'build'
  if (hub.commit !== undefined && about.commit !== undefined) return hub.commit === about.commit ? null : 'build'
  return about.evenKeel === hub.evenKeel && (hub.commit === undefined) === (about.commit === undefined) ? null : 'build'
}

/**
 * The build a machine of another one moves to by itself: a checkout to the hub's commit, a package of npm to the
 * hub's version. None — the same build, a checkout beside a hub with no commit, or a container, which Docker replaces.
 */
export function followTarget(hub: HubBuild, about: MachineAbout): HubBuild | undefined {
  if (about.container === true) return undefined
  if (about.commit !== undefined) return hub.commit !== undefined && (hub.commit !== about.commit || about.unfinished === true) ? hub : undefined
  return hub.evenKeel !== undefined && hub.evenKeel !== about.evenKeel ? { evenKeel: hub.evenKeel } : undefined
}

/** What the page names: the commit's short form, or the version. */
const toOf = (target: HubBuild): string => target.commit ?? target.evenKeel ?? ''
const shown = (to: string): string => (/^[0-9a-f]{40}$/.test(to) ? to.slice(0, 7) : to)

export interface MachineUpdatesOptions {
  hub: HubBuild
  /** The projects whose lanes on the machine a restart would cut now (`busyChains` of those lanes). */
  busy: (machine: string) => string[]
  /** `update.follow` on the machine (`MachineNetwork.follow`): `null` — it moves; else what keeps it, already in its report. */
  ask: (machine: string, build: HubBuild, force: boolean) => Promise<MachineFollow | null>
  name: (machine: string) => string
  /** An entry of the event log opening the machine's page. */
  notify: (notice: Notice, machine: string) => void
  log: (line: string) => void
  /**
   * From `true` to `false` the chain's commands to the machine wait on the hub and its lanes are not stepped
   * (BTN-1925): a restart the hub asked for must not cut a move. Absent — nothing is held.
   */
  hold?: (machine: string, held: boolean) => void
  /** Resolves once no command to the machine waits for its result: `true`, or `false` when `ms` ran out first. */
  idle?: (machine: string, ms: number) => Promise<boolean>
  settleMs?: number
  /** How long the hub waits for the commands under way before it asks anyway. */
  drainMs?: number
  /** How long the chain is held back at most: an update that hangs does not hold it for good. */
  holdMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** The machine's own drain (`DRAIN_MS` of `HubFollower`) comes after this one: the hub's waits longer. */
const DRAIN_MS = 120_000
/** A fetch, two builds, a restart and the hub's contact, with room to spare. */
const HOLD_MS = 10 * 60_000

/**
 * The machines elsewhere coming to the hub's build (BTN-1609): at each snapshot of a machine whose report names
 * another commit (a checkout) or version (a package) on the same API, the hub waits for its lanes to settle, as its
 * own update does, and asks it once per target and process to move (`update.follow`, its `HubFollower`). "Update" on
 * the machine's page asks again, a failed target too. What keeps a machine where it is, and an update that failed
 * there, go to the log and the event log.
 */
export class MachineUpdates {
  /** `machine\0to` already asked for, or told failed: the next snapshots ask nothing. */
  private readonly asked = new Set<string>()
  private readonly failures = new Set<string>()
  /** By machine, the target it took and is moving to: until a report of another build comes. */
  private readonly taken = new Map<string, string>()
  /** By machine held back (`hold`), the timer that lets it go if it does not come back. */
  private readonly holds = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly options: MachineUpdatesOptions) {}

  /** The target the machine took and is moving to; `undefined` — none under way as far as the hub knows. */
  moving(machine: string): string | undefined {
    return this.taken.get(machine)
  }

  /** The chain holds its commands to the machine back while it moves to the hub's build: its lanes wait (BTN-1925). */
  updating(machine: string): boolean {
    return this.holds.has(machine)
  }

  /**
   * The machine's report is its build now: it came with a snapshot, or with a handshake refused for its API version.
   * Resolves once the ask, if any, is answered.
   */
  async seen(machine: string, about: MachineAbout): Promise<void> {
    const target = followTarget(this.options.hub, about)
    const refused = buildGap(this.options.hub, about) === 'protocol'
    if (refused) this.tellRefused(machine, about)
    if (target === undefined || refused) {
      this.taken.delete(machine)
      if (this.release(machine)) this.options.log(`machines: machine ${machine} (${this.options.name(machine)}) is back on the hub's build: the chain's commands go to it again`)
      return
    }
    const to = toOf(target)
    if (this.taken.get(machine) !== to) this.taken.delete(machine)
    const key = `${machine}\0${to}`
    if (about.follow?.stuck === 'failed' && about.follow.to === to) {
      this.asked.add(key)
      this.taken.delete(machine)
      this.release(machine)
      if (!this.failures.has(key)) {
        this.failures.add(key)
        this.options.log(`machines: machine ${machine} (${this.options.name(machine)}): its update to the hub's ${to} failed and was rolled back; its log is logs/update.log there`)
        this.options.notify(notice('machines.updateFailed', { name: this.options.name(machine), to: shown(to) }), machine)
      }
      return
    }
    if (this.asked.has(key)) return
    this.asked.add(key)
    const from = about.commit ?? about.evenKeel
    this.options.log(`machines: machine ${machine} (${this.options.name(machine)}) runs ${from}, the hub ${to}: it is asked to come to the hub's build once its lanes settle`)
    await this.run(machine, target, false)
  }

  /** A refused machine takes no work and sends no snapshot: what keeps it from the hub's build, once per target (BTN-2834). */
  private tellRefused(machine: string, about: MachineAbout): void {
    const { hub } = this.options
    const { follow } = about
    // A package and a container name the hub's version as their target, a checkout its commit.
    if (follow === undefined || (follow.to !== hub.commit && follow.to !== hub.evenKeel)) return
    const key = `${machine}\0${follow.to}`
    if (this.failures.has(key)) return
    this.failures.add(key)
    const name = this.options.name(machine)
    this.options.log(`machines: machine ${machine} (${name}) is refused for its API version and does not move to the hub's ${follow.to}: ${follow.stuck}`)
    this.options.notify(notice('machines.updateRefused', { name, to: shown(follow.to), stuck: follow.stuck }), machine)
  }

  /** "Update" on the machine's page: asks at once after the settle, a target an update failed at too. */
  update(machine: string, about: MachineAbout): Promise<void> {
    const target = followTarget(this.options.hub, about)
    if (target === undefined || buildGap(this.options.hub, about) === 'protocol') throw fail('machines.noUpdate', { name: this.options.name(machine) })
    const key = `${machine}\0${toOf(target)}`
    this.asked.add(key)
    this.failures.delete(key)
    this.options.log(`machines: "Update" of machine ${machine} (${this.options.name(machine)}) to the hub's ${toOf(target)} asked from the page`)
    return this.run(machine, target, true)
  }

  private async run(machine: string, target: HubBuild, force: boolean): Promise<void> {
    const { options } = this
    const now = options.now ?? Date.now
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const deadline = now() + (options.settleMs ?? SETTLE_MS)
    let busy = options.busy(machine)
    while (busy.length > 0 && now() < deadline) {
      await sleep(SETTLE_POLL_MS)
      busy = options.busy(machine)
    }
    if (busy.length > 0) options.log(`machines: ${busy.join(', ')} did not settle on machine ${machine}, it updates anyway`)
    const to = toOf(target)
    const name = options.name(machine)
    this.hold(machine, to)
    if (options.idle !== undefined && !(await options.idle(machine, options.drainMs ?? DRAIN_MS))) {
      options.log(`machines: commands to machine ${machine} (${name}) still wait for their results, it updates anyway`)
    }
    let answer: MachineFollow | null
    try {
      answer = await options.ask(machine, target, force)
    } catch (error) {
      this.release(machine)
      const message = error instanceof Error ? error.message : String(error)
      options.log(`machines: machine ${machine} (${name}) was not asked to update to ${to}: ${message}`)
      options.notify(notice('machines.updateFailed', { name, to: shown(to) }, { detail: message }), machine)
      return
    }
    if (answer === null) {
      this.taken.set(machine, to)
      options.log(`machines: machine ${machine} (${name}) moves to the hub's ${to}`)
      return
    }
    this.release(machine)
    this.taken.delete(machine)
    options.log(`machines: machine ${machine} (${name}) does not move to the hub's ${to}: ${answer.stuck}`)
    const code = answer.stuck === 'dirty' ? 'machines.updateDirty' : answer.stuck === 'manual' ? 'machines.updateManual' : 'machines.updateFailed'
    options.notify(notice(code, { name, to: shown(answer.to) }), machine)
  }

  private hold(machine: string, to: string): void {
    const { options } = this
    if (options.hold === undefined) return
    clearTimeout(this.holds.get(machine))
    const ms = options.holdMs ?? HOLD_MS
    const timer = setTimeout(() => {
      options.log(`machines: machine ${machine} (${options.name(machine)}) is not back on the hub's ${to} after ${Math.round(ms / 60_000)} min: the chain's commands go to it again`)
      this.release(machine)
    }, ms)
    timer.unref?.()
    const held = this.holds.has(machine)
    this.holds.set(machine, timer)
    if (!held) options.hold(machine, true)
  }

  /** `true` — the machine was held back. */
  private release(machine: string): boolean {
    const timer = this.holds.get(machine)
    if (timer === undefined) return false
    clearTimeout(timer)
    this.holds.delete(machine)
    this.options.hold?.(machine, false)
    return true
  }
}
