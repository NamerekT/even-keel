import { notice, type Notice } from '../notice/notice.js'

/** The machine a launch block came from, as the hub knows it. */
export interface BlockedOn {
  id: string
  /** The name the person gave it; empty when the hub has none. */
  name: string
  own: boolean
}

/** Where a task's launch may go, as the hub knows it (BTN-1986). */
export interface LaunchPlaces {
  /** The machine the task went to; `undefined` — none yet. */
  bound: string | undefined
  /** The lane's machine, where a task bound to none goes; `undefined` — no lane asks. */
  lane: string | undefined
  /** The machines that take tasks now, serve the project and may run the task, in the order they pull. */
  open: () => readonly string[]
}

/**
 * The launch block of a task, asked of the machine it goes to (BTN-1986): the one it went to, else the lane's, else each
 * one it may go to — a machine that would start it is no block, and none at all is none: the lane that takes the task
 * asks its own machine. The block comes with the first machine asked, for `namedBlock`.
 */
export function launchBlockAt(places: LaunchPlaces, blockOf: (machine: string) => Notice | undefined): { machine: string; block: Notice } | undefined {
  const asked = places.bound ?? places.lane
  let first: { machine: string; block: Notice } | undefined
  for (const machine of asked === undefined ? places.open() : [asked]) {
    const block = blockOf(machine)
    if (block === undefined) return undefined
    first ??= { machine, block }
  }
  return first
}

/**
 * Whether the block says the machine cannot take the task: it has no folder of the account, or the profile and the
 * account, each from its own level, are of different agents (BTN-2106), or the account's sign-in there is gone or run
 * out (EKR-269). Nothing starts there on another account. A lapsed sign-in keeps a task that already launched there
 * (`launched`): it waits for it. Asked with no task, a lapsed sign-in is not counted.
 */
export function cannotRun(block: Notice | undefined, launched: () => boolean = () => true): boolean {
  if (block === undefined) return false
  if (['machines.accountAbsent', 'chain.profileAgent', 'chain.noAccount'].includes(block.code)) return true
  return (block.code === 'account.signedOut' || block.code === 'account.loginExpired') && !launched()
}

/**
 * A machine's launch block as the hub's chain shows it: only the hub knows the name the person gave the machine. A
 * missing checked copy on a machine elsewhere is not the hub page's to download (BTN-1516): it says whether the machine
 * is downloading it, waits for the hub's consent (`consents`, the hub's `cli.downloaded`) or failed with it.
 */
export function namedBlock(block: Notice | undefined, machine: BlockedOn, consents: readonly string[]): Notice | undefined {
  if (block?.code === 'machines.accountAbsent') return notice('machines.accountAbsent', { ...block.params, machine: machine.id, name: machine.name })
  // On a machine elsewhere the pair comes from its own levels too, so the message leads to them (BTN-2106).
  if (block?.code === 'chain.profileAgent' && !machine.own) return notice('machines.profileAgent', { ...block.params, machine: machine.id, name: machine.name })
  // A sign-in run out elsewhere is renewed on that machine, not on the hub's Accounts page (BTN-2013).
  if ((block?.code === 'account.signedOut' || block?.code === 'account.loginExpired') && !machine.own) {
    // A machine of an older version names no agent or folder.
    const { account = '', agent, folder } = block.params
    return notice('machines.accountSignedOut', { account, machine: machine.id, name: machine.name, ...(agent !== undefined && folder !== undefined && { agent, folder }) })
  }
  if (block?.code !== 'agent.copyMissing' || machine.own) return block
  const { title, agent = '', downloading } = block.params
  const state = downloading === true ? 'downloading' : consents.includes(agent) ? 'failed' : 'consent'
  return notice('machines.copyMissing', { title, agent, machine: machine.id, name: machine.name, state })
}
