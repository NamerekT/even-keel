import type { AccountView } from '../account/model.js'
import { hubFolderOf } from '../account/same-account.js'
import { linkRefusal, type AccountLinks } from '../link/account-links.js'
import type { BriefAccount } from '../machine/account-here.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { AccountControl } from '../server-control.js'
import { machineAccountOf } from './machine-page.js'

export interface MachineAccountDeps {
  online(machine: string): boolean
  /** The machine's own `AccountControl` through the link; refuses a machine unknown or revoked. */
  control(machine: string): Promise<Pick<AccountControl, 'remove' | 'keep' | 'switchApp' | 'rename' | 'addApiKey' | 'replaceApiKey' | 'readApiKey'>>
  /** The machine's accounts panel as its last snapshot posted it; `undefined` — none since the hub started. */
  panel(machine: string): AccountView | undefined
  /** The machines elsewhere the hub has, not revoked. */
  machines(): string[]
  name(machine: string): string
  /** The hub's own accounts panel. */
  hubView(): AccountView
  hub: Pick<AccountControl, 'rename' | 'switchTo'>
  /** The key the hub's folder keeps itself (EKR-155); `undefined` — no such folder, or it keeps none. */
  hubKey(account: string): string | undefined
  /** The links of machines' folders to the hub's made by hand (EKR-170). */
  links: Pick<AccountLinks, 'of' | 'hubOf' | 'link' | 'unlink' | 'outgrownOf'>
  /** Whose account each of the hub's folders is, as the brief tells it (`briefAccounts`). */
  hubAccounts(): Record<string, BriefAccount>
  /** The claude.ai account of the machine's folder as its facts tell it (`MachineFacts.identities`); `undefined` — none. */
  identity(machine: string, folder: string): string | undefined
  /** A link of the machine changed: its brief goes now, and the page reads the machines anew. */
  linked(machine: string): void
  /** A new token or key went into the machine's folder: the sign-in cards waiting for it go on (BTN-2600). */
  replaced(machine: string, account: string): void
  log(line: string): void
}

/**
 * What a machine elsewhere's view does with its accounts (BTN-1584, `docs/accounts.md`, "A machine's accounts"): each
 * names the machine's folder. Removing, keeping and VS Code run on the machine, its own guards refusing there; the name
 * and Even Keel's account of an account the hub has are the hub's folder's, one for the hub and every machine.
 */
export interface MachineAccountCommands {
  remove(machine: string, account: string): Promise<void>
  keep(machine: string, account: string): Promise<void>
  app(machine: string, app: string, account: string): Promise<void>
  rename(machine: string, account: string, name: string): Promise<void>
  switchTo(machine: string, account: string): Promise<void>
  /**
   * An API key for the machine (BTN-1684), kept in its folder there as the hub keeps its own and checked there with the
   * provider: into `folder` when that folder keeps a key of its own, else in a new folder of that folder's agent and
   * name, or of `agent` and `name`. The key goes only as the command's payload, never into the log.
   */
  key(machine: string, given: MachineKey): Promise<void>
  /**
   * The key another place's folder keeps — the hub's or another machine's (EKR-155) — given to the machine as a typed
   * key is (`key`). The page names only the folder; the hub reads the key itself, a machine's through
   * `account.readApiKey`, and it is never logged.
   */
  sharedKey(machine: string, given: SharedKey): Promise<void>
  /** A new long token or key in the place of the folder's own, as the hub's `account/key` (BTN-2600). */
  replaceKey(machine: string, account: string, key: string): Promise<void>
  /**
   * Links the machine's folder to the hub's folder `hub` by hand (EKR-170, `docs/machines/pool.md`, "A link by hand"):
   * the machine runs the hub folder's account on it, over what the matching finds. Refused for another agent, or when
   * both sides know an e-mail or a claude.ai account and they differ. Kept on the hub: a machine off the link takes it
   * with its next brief.
   */
  link(machine: string, account: string, hub: string): Promise<void>
  unlink(machine: string, account: string): Promise<void>
}

export interface SharedKey extends Omit<MachineKey, 'key'> {
  /** The folder whose key it is: the hub's, or `machine`'s. */
  from: { machine?: string; account: string }
}

export interface MachineKey {
  agent: string
  key: string
  name: string
  /** The machine's folder the key is entered from: its row signed out. */
  folder?: string
  /** OpenCode Go's `opencode-go`, as the hub's own `account/api` takes it (BTN-1999). */
  provider?: string
}

export function machineAccountCommands(deps: MachineAccountDeps): MachineAccountCommands {
  const control = async (machine: string) => {
    if (!deps.online(machine)) throw fail('machines.accountsOffline', { name: deps.name(machine) })
    return deps.control(machine)
  }
  const folder = (machine: string, account: string) => {
    const entry = deps.panel(machine)?.accounts.find((each) => each.key === account)
    if (entry === undefined) throw fail('account.unknown', { key: account })
    const { email } = machineAccountOf(entry, undefined, deps.panel(machine)?.accounts)
    const linked = deps.links.hubOf(machine, account)
    const hub = (linked === undefined ? undefined : deps.hubView().accounts.find((each) => each.key === linked))
      ?? hubFolderOf(deps.hubView().accounts, entry.agent, email, entry.heldKey?.print)
    return { email, entry, hub }
  }
  const deliver = async (there: Awaited<ReturnType<typeof control>>, machine: string, { agent, key, name, folder, provider }: MachineKey) => {
    const entry = folder === undefined ? undefined : deps.panel(machine)?.accounts.find((each) => each.key === folder)
    if (folder !== undefined && entry === undefined) throw fail('account.unknown', { key: folder })
    if (entry !== undefined && machineAccountOf(entry).keyReplaceable === true) {
      deps.log(`machines: a new API key goes into the account folder ${entry.key} on machine ${machine}`)
      await there.replaceApiKey(entry.key, key)
      deps.replaced(machine, entry.key)
      return
    }
    const of = entry?.agent ?? agent
    deps.log(`machines: an API account of ${of} is added on machine ${machine}`)
    const label = name.trim() === '' ? (folder ?? '') : name
    await (provider === undefined ? there.addApiKey(label, key, of) : there.addApiKey(label, key, of, provider))
  }
  // The copies of one key on the other machines on the link take the name too: no hub folder holds it for them.
  const renameCopies = async (machine: string, agent: string, print: string, name: string) => {
    for (const other of deps.machines()) {
      if (other === machine || !deps.online(other)) continue
      for (const each of deps.panel(other)?.accounts ?? []) {
        if (each.agent !== agent || each.heldKey?.print !== print) continue
        try {
          await (await deps.control(other)).rename(each.key, name)
        } catch (error) {
          deps.log(`machines: the account folder ${each.key} on machine ${other} keeps its name: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }
  return {
    async remove(machine, account) {
      const there = await control(machine)
      deps.log(`machines: the account folder ${account} is removed on machine ${machine} once its sessions there end`)
      await there.remove(account)
    },
    async keep(machine, account) {
      await (await control(machine)).keep(account)
    },
    async app(machine, app, account) {
      const there = await control(machine)
      deps.log(`machines: ${app} on machine ${machine} is pointed at its account folder ${account}`)
      await there.switchApp(app, account)
    },
    async rename(machine, account, name) {
      const there = await control(machine)
      const { hub, entry } = folder(machine, account)
      if (hub !== undefined) return deps.hub.rename(hub.key, name)
      await there.rename(account, name)
      if (entry.heldKey?.print !== undefined) await renameCopies(machine, entry.agent, entry.heldKey.print, name)
    },
    async switchTo(machine, account) {
      await control(machine)
      const { email, hub } = folder(machine, account)
      if (hub === undefined) throw fail('machines.accountNotOnHub', { name: deps.name(machine), account: email ?? account })
      if (hub.key === deps.hubView().active) return
      deps.log(`machines: Even Keel's account moves to the hub's folder ${hub.key}, the account of folder ${account} on machine ${machine}`)
      try {
        await deps.hub.switchTo(hub.key)
      } catch (error) {
        if (!(error instanceof NoticeError && error.notice.code === 'account.alreadyActive')) throw error
      }
    },
    async key(machine, given) {
      await deliver(await control(machine), machine, given)
    },
    async sharedKey(machine, { from, ...given }) {
      const there = await control(machine)
      const key = from.machine === undefined ? deps.hubKey(from.account) : await (await control(from.machine)).readApiKey(from.account)
      if (key === undefined) throw fail('account.unknown', { key: from.account })
      const place = from.machine === undefined ? 'the hub' : `machine ${from.machine}`
      deps.log(`machines: the API key of the account folder ${from.account} on ${place} goes to machine ${machine}`)
      const name = given.name.trim() === '' && given.folder === undefined ? from.account : given.name
      await deliver(there, machine, { ...given, key, name })
    },
    async replaceKey(machine, account, key) {
      const there = await control(machine)
      deps.log(`machines: a new token or key goes into the account folder ${account} on machine ${machine}`)
      await there.replaceApiKey(account, key)
      deps.replaced(machine, account)
    },
    async link(machine, account, hub) {
      const { email, entry } = folder(machine, account)
      const target = deps.hubView().accounts.find((each) => each.key === hub)
      if (target === undefined) throw fail('account.unknown', { key: hub })
      const told = deps.hubAccounts()[hub]
      const there = deps.identity(machine, account)
      const refusal = linkRefusal(
        { agent: target.agent, ...(told?.account !== undefined && { account: told.account }), email: told?.email ?? target.status?.email ?? null },
        { agent: entry.agent, ...(there !== undefined && { account: there }), email },
      )
      if (refusal !== null) throw fail(refusal, { name: deps.name(machine), account: email ?? account, hub: target.name ?? target.status?.email ?? hub })
      await deps.links.link(machine, hub, account)
      deps.log(`machines: the account folder ${account} on machine ${machine} is linked to the hub's folder ${hub} by hand`)
      deps.linked(machine)
    },
    async unlink(machine, account) {
      const hub = deps.links.hubOf(machine, account)
      // A link outgrown is already dropped (EKR-202): unlinking takes only its mark off the row.
      const outgrown = hub === undefined ? deps.links.outgrownOf(machine, account) : undefined
      if (hub === undefined && outgrown === undefined) return
      await deps.links.unlink(machine, account)
      if (hub !== undefined) deps.log(`machines: the account folder ${account} on machine ${machine} is no longer linked to the hub's folder ${hub}`)
      deps.linked(machine)
    },
  }
}
