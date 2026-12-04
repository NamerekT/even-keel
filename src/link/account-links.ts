import type { BriefAccount } from '../machine/account-here.js'
import type { Queryable } from '../storage/database.js'
import { setStateValue, stateValue } from '../storage/service-state.js'

const KEY = 'machines.accountLinks'

/**
 * The links the user made by hand between a machine's account folder and the hub's (EKR-170, `docs/machines/pool.md`,
 * "A link by hand"): by machine, the hub's folder → the machine's. One hub folder links one folder of a machine and one
 * folder links one hub folder. Kept in `service_state` (`machines.accountLinks`), read once by `load`; a change is written at once.
 */
export class AccountLinks {
  private links: Record<string, Record<string, string>> = {}

  constructor(private readonly db: Queryable) {}

  async load(): Promise<void> {
    const value = await stateValue(this.db, KEY)
    this.links = isLinks(value) ? value : {}
  }

  /** By the hub's folder, the machine's folder linked to it. */
  of(machine: string): Record<string, string> {
    return { ...this.links[machine] }
  }

  /** The hub's folder the machine's `folder` is linked to; `undefined` — none. */
  hubOf(machine: string, folder: string): string | undefined {
    return Object.entries(this.links[machine] ?? {}).find(([, there]) => there === folder)?.[0]
  }

  async link(machine: string, hub: string, folder: string): Promise<void> {
    const kept = Object.entries(this.links[machine] ?? {}).filter(([key, there]) => key !== hub && there !== folder)
    await this.save(machine, { ...Object.fromEntries(kept), [hub]: folder })
  }

  async unlink(machine: string, folder: string): Promise<void> {
    await this.save(machine, Object.fromEntries(Object.entries(this.links[machine] ?? {}).filter(([, there]) => there !== folder)))
  }

  /** Drops the links to the machine's folders not among `folders`: a folder removed there takes its link along. The ones dropped. */
  async keep(machine: string, folders: readonly string[]): Promise<string[]> {
    const links = Object.entries(this.links[machine] ?? {})
    const dropped = links.filter(([, there]) => !folders.includes(there)).map(([, there]) => there)
    if (dropped.length > 0) await this.save(machine, Object.fromEntries(links.filter(([, there]) => folders.includes(there))))
    return dropped
  }

  private async save(machine: string, links: Record<string, string>): Promise<void> {
    const next = { ...this.links }
    if (Object.keys(links).length === 0) delete next[machine]
    else next[machine] = links
    await setStateValue(this.db, KEY, next)
    this.links = next
  }
}

function isLinks(value: unknown): value is Record<string, Record<string, string>> {
  const isRecord = (each: unknown): each is Record<string, unknown> => each !== null && typeof each === 'object' && !Array.isArray(each)
  return isRecord(value) && Object.values(value).every((links) => isRecord(links) && Object.values(links).every((folder) => typeof folder === 'string'))
}

/** What the link of two folders tells of their account: the claude.ai account, the e-mail and the agent. */
export type LinkSide = Pick<BriefAccount, 'agent' | 'account' | 'email'> & { keyPrint?: string }

/**
 * Why the hub's folder and a machine's may not be linked (EKR-170): another agent, or two e-mails or two claude.ai
 * accounts both known and not the same, so one account's limits would show under another. Two keys of other prints
 * may: that is one account under two keys. `null` — they may.
 */
export function linkRefusal(hub: LinkSide, there: LinkSide): 'machines.linkOtherAgent' | 'machines.linkOtherAccount' | null {
  if (hub.agent !== there.agent) return 'machines.linkOtherAgent'
  if (hub.account !== undefined && there.account !== undefined && hub.account !== there.account) return 'machines.linkOtherAccount'
  if (hub.email !== null && there.email !== null && hub.email.toLowerCase() !== there.email.toLowerCase()) return 'machines.linkOtherAccount'
  return null
}
