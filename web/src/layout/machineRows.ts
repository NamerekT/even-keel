import type { ReactNode } from 'react'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { notice, type Notice } from '../../../src/notice/notice.js'
import type { Send } from './accountParts.js'
import type { MachineCard } from '../../../src/state.js'
import { accountName } from '../accountName.js'
import { entrySlot } from '../accounts.js'
import type { MachineAccounts, MachineAway, MachineUse } from '../machineAccountView.js'
import { sameEmail } from '../machineSignIn.js'

/**
 * A machine elsewhere's view in the hub's account blocks (BTN-1570): the header's levels, the drawer and the page's
 * table show its accounts and limits; their rows hold no control of the hub's folders, only "Sign in" there.
 */
export interface MachineRows extends MachineAccounts {
  card: MachineCard
  /** By key of the view: where the machine takes the account, as "Used by". */
  uses: Map<string, MachineUse[]>
  /** The "Sign in" on the machine of a row it is not signed in to. */
  signIn: (away: MachineAway) => ReactNode
  /** The hub's own view: an account keeps the colour it has on the hub's pages. */
  hub: AccountView
  /** A command or a sign-in is under way there. */
  busy: boolean
  /** It is on the link: its sign-ins can run. */
  online: boolean
  /** "Add account" can not open now: busy, off the link, or the hub's own sign-in is under way. */
  addOff: boolean
  failure: Notice | null
  /** The row menu's commands, each sent as the machine's (`machineSend`, BTN-1584). */
  send: Send
  /** The same as `send` over another command's `send`: a row menu's window sends through its own, to show the refusal in it (EKR-168). */
  route: (send: Send) => Send
  /** Why Even Keel can not move to a row: the hub has no folder of its account, or is on it already. */
  switchOff: (key: string) => Notice | undefined
}

/** A row menu's `account/*` command and the hub's command that does it on the machine (BTN-1584). */
const MACHINE_COMMANDS: Readonly<Record<string, string>> = {
  'account/remove': 'machines/account/remove',
  'account/keep': 'machines/account/keep',
  'account/app': 'machines/account/app',
  'account/name': 'machines/account/name',
  'account/switch': 'machines/account/switch',
  'account/link': 'machines/account/link',
  'account/unlink': 'machines/account/unlink',
}

/**
 * The row menu's `send` in a machine's view: each command the machine's, naming its folder of the row; any other, or a
 * row with no folder there (a hub subscription not signed in there), is not sent.
 */
export function machineSend(send: Send, machine: string, folders: ReadonlyMap<string, string>): Send {
  return (name, body = {}) => {
    const command = MACHINE_COMMANDS[name]
    const folder = typeof body.account === 'string' ? folders.get(body.account) : undefined
    if (command === undefined || folder === undefined) return Promise.resolve(false)
    return send(command, { ...body, machine, account: folder })
  }
}

/**
 * The row's folder there outgrew its link by hand (EKR-202): signed in to another account since, the hub dropped the
 * link. The notice names the folder by its e-mail and the hub's account by its name; `undefined` — no such link.
 */
export function linkOutgrown(accounts: MachineAccounts, card: MachineCard, hub: AccountView, key: string): Notice | undefined {
  const outgrown = accounts.outgrown.get(key)
  if (outgrown === undefined) return undefined
  const entry = accounts.view.accounts.find((each) => each.key === key)
  const target = hub.accounts.find((each) => each.key === outgrown)
  const account = entry?.status?.email ?? accounts.folders.get(key) ?? key
  return notice('machines.linkOutgrown', { name: card.name, account, hub: target === undefined ? outgrown : accountName(target, hub.accounts) })
}

/**
 * Even Keel's account is the hub's: a machine's account the hub has no folder of can not take it (`docs/accounts.md`).
 * It can still be a project's (BTN-1986): the notice names a project of the machine's pool, one it takes tasks of first,
 * whose settings its button opens (EKR-156). Another folder of the account the hub's `active` folder holds has nothing
 * to move either: which folder here runs it is the machine's matching, or a link by hand (BTN-2568).
 */
export function machineSwitchOff(accounts: MachineAccounts, card: MachineCard, active: string): (key: string) => Notice | undefined {
  const project = (card.projects.find((each) => each.enabled) ?? card.projects[0])?.project
  return (key) => {
    const hub = accounts.hubFolders.get(key)
    if (hub !== undefined) return hub === active ? notice('machines.accountHeld', {}) : undefined
    const entry = accounts.view.accounts.find((each) => each.key === key)
    const account = entry?.status?.email ?? accounts.folders.get(key) ?? key
    return notice('machines.accountNotOnHub', project === undefined ? { name: card.name, account } : { name: card.name, account, project })
  }
}

/** The series colour of an account's row: in a machine's view the hub's of the same e-mail, none for one the hub lacks. */
export function rowSlot(view: AccountView, entry: AccountEntry, machine: MachineRows | undefined): number | null {
  if (machine === undefined) return entrySlot(view, entry)
  const email = entry.status?.email ?? null
  const owner = machine.hub.accounts.find((each) => each.agent === entry.agent && sameEmail(each.status?.email ?? null, email))
  return owner === undefined ? null : entrySlot(machine.hub, owner)
}
