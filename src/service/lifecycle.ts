import { executionOfChoices, transportOf } from '../account/transport.js'
import { needsCheckedCli } from '../agent/providers.js'
import { CLAUDE } from '../claude/name.js'
import { stopOnSignals } from '../diagnostics/stop.js'
import type { ServiceContext } from '../service.js'
import { setStateValue, stateValue } from '../storage/service-state.js'

type LifecycleContext = Pick<ServiceContext,
  | 'SHUTDOWN_MS'
  | 'account'
  | 'backups'
  | 'cliChecks'
  | 'cliCopies'
  | 'cliVersions'
  | 'configStore'
  | 'envChanged'
  | 'envFile'
  | 'homes'
  | 'ledger'
  | 'limits'
  | 'modelsDev'
  | 'machineLink'
  | 'listen'
  | 'memory'
  | 'monitor'
  | 'openCodeMove'
  | 'owners'
  | 'packages'
  | 'packageHub'
  | 'profiles'
  | 'readers'
  | 'saveAccounts'
  | 'server'
  | 'stateDb'
  | 'tally'
  | 'tallyMode'
  | 'trackers'
  | 'updater'
  | 'updates'
  | 'vscode'
  | 'writes'
>

/**
 * What a stop signal closes before the exit. The gateway's servers go too: under systemd (`KillMode=process`) and
 * launchd (`AbandonProcessGroup`) they would outlive node with the tracker credentials of their start (BTN-720).
 */
export function shutdown(ctx: Pick<LifecycleContext, 'backups' | 'cliChecks' | 'machineLink' | 'memory' | 'packages' | 'packageHub' | 'stateDb' | 'tally' | 'writes'>): Promise<unknown> {
  ctx.stateDb.stopping?.()
  ctx.cliChecks.stop()
  ctx.memory.stop()
  // The hub's end of the link writes to the state database: both ends stop before it closes.
  const database = Promise.allSettled([ctx.backups.stop(), ctx.machineLink.close(), ctx.writes.settled()]).then(() => ctx.stateDb.close())
  return Promise.allSettled([ctx.packages.close(), ctx.packageHub.close(), ctx.tally.stop(), database])
}

/** Once, at the first start of an install without launch profiles (BTN-2104): deleted later, they do not come back. */
export async function seedProfiles({ configStore, homes, stateDb, writes }: Pick<LifecycleContext, 'configStore' | 'homes' | 'stateDb' | 'writes'>): Promise<void> {
  if ((await stateValue(stateDb.db, 'profiles.seeded')) !== undefined) return
  configStore.seedLaunchProfiles(homes.list().map((home) => home.agent))
  writes.add('the first launch profiles', setStateValue(stateDb.db, 'profiles.seeded', new Date().toISOString()))
}

export function start(ctx: LifecycleContext): void {
  void seedProfiles(ctx).catch((error: unknown) => console.warn(`config: the first launch profiles were not made: ${(error as Error).message}`))
  if (ctx.ledger.transports !== undefined) {
    const choices = Object.entries(ctx.ledger.transports).flatMap(([key, transport]) => {
      const home = ctx.homes.find(key)
      return home?.agent === CLAUDE ? [{ key, transport, apiKey: ctx.homes.apiKeyOf(home) !== null }] : []
    })
    const { execution, moved } = executionOfChoices(choices)
    if (needsCheckedCli(CLAUDE, execution) && ctx.configStore.current.cli[CLAUDE] !== 'checked') ctx.configStore.saveCli(CLAUDE, 'checked')
    if (execution !== ctx.configStore.current.execution[CLAUDE]) ctx.configStore.saveExecution(CLAUDE, execution)
    console.log(`accounts: Claude sessions run by execution.claude ${execution}, from the transports the accounts had`)
    for (const each of moved) console.log(`accounts: ${each.key} ran its sessions on ${each.transport}, now on ${transportOf(CLAUDE, execution, each.apiKey)}`)
    void ctx.writes.settled().then(() => {
      const { transports: _, ...rest } = ctx.ledger
      ctx.saveAccounts(rest)
    })
  }
  ctx.monitor.start()
  void ctx.owners.scan()
  ctx.limits.start()
  ctx.updates.start()
  void ctx.updater.start().catch((error: unknown) => console.warn(`updates: ${(error as Error).message}`))
  ctx.cliVersions.start()
  ctx.modelsDev.start()
  ctx.cliCopies.resume()
  void ctx.openCodeMove.resume().catch((error: unknown) => console.warn(`opencode: ${String(error)}`))
  ctx.account.start()
  ctx.vscode.start()
  ctx.configStore.watch()
  void ctx.memory.apply()
  void ctx.packages.start()
  void ctx.packageHub.start().catch((error: unknown) => console.warn(`hub mcp gateway: ${String(error)}`))
  ctx.tally.start()
  if (ctx.configStore.current.tally === null && ctx.tallyMode() !== null) {
    ctx.configStore.saveTally(ctx.tallyMode()!)
    console.log(`tally: stats stay ${ctx.tallyMode()}, as they ran before the setting`)
  }
  ctx.envFile.subscribe((changed) => void ctx.envChanged(changed))
  ctx.envFile.watch()
  stopOnSignals(() => shutdown(ctx), ctx.SHUTDOWN_MS)
  ctx.server.listen(ctx.listen.port, ctx.listen.host, () => {
    console.log(`even-keel listening on http://${ctx.listen.host}:${ctx.listen.port}`)
  })
  ctx.trackers.apply(ctx.readers(), ctx.profiles.current())
  ctx.profiles.start()
}
