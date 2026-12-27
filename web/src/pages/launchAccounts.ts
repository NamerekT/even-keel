import type { AccountView } from '../../../src/account/model.js'
import type { EvenKeelState, MachineAccount } from '../../../src/state.js'
import { hubFoldersOf, machineEntry } from '../accountName.js'

/** The accounts a launch choice offers. */
export interface LaunchAccounts {
  /** The hub's view with the folders only the level's machines have, each under its folder's name. */
  view: AccountView
  /** By `agent:key` of such a folder, the names of the machines that have it. */
  only: ReadonlyMap<string, string[]>
}

/** The machines a project's sessions may run on: every one of its list, a turned-off one too, which a task may be pinned to. */
export const projectMachinesOf = (state: Pick<EvenKeelState, 'pools' | 'projectMachines'>, project: string): readonly string[] =>
  state.projectMachines?.[project] ?? state.pools?.[project] ?? []

/**
 * What a level whose sessions may run on `machines` chooses among (BTN-2617). A folder only a machine has is kept by its
 * name, which the machine takes when the hub has no folder of that name (`folderHere`): so one the hub's view has the name
 * of is left out, as is one standing for a hub account, which is offered already, and one another folder replaced.
 */
export function launchAccounts(state: Pick<EvenKeelState, 'account' | 'machineSignIns'>, machines: readonly string[]): LaunchAccounts {
  const hub = state.account
  const found = new Map<string, { folder: MachineAccount; machines: string[]; mixed: boolean }>()
  for (const signIn of state.machineSignIns ?? []) {
    if (!machines.includes(signIn.machine)) continue
    for (const folder of signIn.accounts) {
      if (folder.worksIn !== undefined || hub.accounts.some((entry) => entry.key === folder.key) || hubFoldersOf(hub.accounts, folder).length > 0) continue
      const id = `${folder.agent}:${folder.key}`
      const same = found.get(id)
      if (same === undefined) {
        found.set(id, { folder, machines: [signIn.name], mixed: false })
        continue
      }
      same.machines.push(signIn.name)
      same.mixed ||= same.folder.email !== folder.email
      // The signed-in one tells of the account: a signed-out folder would mark the choice as one nothing runs on.
      if (!same.folder.signedIn && folder.signedIn) same.folder = folder
    }
  }
  if (found.size === 0) return { view: hub, only: new Map() }
  const added = [...found.values()].map(({ folder, mixed }) => {
    // Which account runs under one name of several depends on the machine: it goes by the name alone.
    const told = mixed ? { ...folder, email: null, name: folder.key } : folder
    return { ...machineEntry(told, undefined), key: folder.key }
  })
  return { view: { ...hub, accounts: [...hub.accounts, ...added] }, only: new Map([...found].map(([id, each]) => [id, each.machines])) }
}
