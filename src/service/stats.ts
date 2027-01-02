import { join } from 'node:path'
import { accountsRoot, codexAccountsRoot, copilotAccountsRoot, openCodeAccountsRoot } from '../account/homes.js'
import { chatFaces } from '../chats/store.js'
import { firstByKey, localUrlOf } from '../config.js'
import { envTargets } from '../env-file.js'
import { home as dataHome, root } from '../locations.js'
import { hulyProfilesOf } from '../stats/huly-profiles.js'
import { StatsReader } from '../stats/reader.js'
import { tallyKey } from '../stats/mode.js'
import { TallyService } from '../stats/tally.js'
import { ADAPTERS } from '../tracker/adapters.js'
import { timeTrackers } from '../tracker/trackers.js'
import type { ServiceContext } from '../service.js'
import { hubFolders, limitAccounts, limitGroups } from './limit-accounts.js'

type StatsContext = Pick<ServiceContext,
  | 'TALLY_FIRST_DELAY_MS'
  | 'TALLY_INTERVAL_MS'
  | 'account'
  | 'applyGuard'
  | 'applyTally'
  | 'configStore'
  | 'db'
  | 'dispatcher'
  | 'getState'
  | 'homes'
  | 'hub'
  | 'leakChoices'
  | 'limits'
  | 'listen'
  | 'machineLink'
  | 'machineLinked'
  | 'newTally'
  | 'owners'
  | 'pinnedCheckpoint'
  | 'profiles'
  | 'readers'
  | 'rebind'
  | 'spendsByKey'
  | 'stateDir'
  | 'stats'
  | 'tally'
  | 'tallyMode'
  | 'tallyRestarts'
  | 'tallyRuns'
>

export function wireNewTally(ctx: StatsContext): () => TallyService {
  return () =>
    new TallyService({
      mode: ctx.tallyMode(),
      root,
      home: dataHome,
      stateDir: ctx.stateDir,
      env: process.env,
      intervalMs: ctx.TALLY_INTERVAL_MS,
      firstDelayMs: ctx.TALLY_FIRST_DELAY_MS,
      evenKeelUrl: () => localUrlOf(ctx.listen),
      huly: () => hulyProfilesOf(ctx.readers(), ctx.profiles.current()),
      trackers: () => timeTrackers(ctx.readers(), ctx.profiles.current(), ADAPTERS),
      log: (message) => console.log(message),
      changed: () => ctx.hub.broadcastSoon('state', ctx.getState),
      ran: () => {
        ctx.stats.attributeAfterRun()
        ctx.stats.sharesSoon()
      },
    })
}

/** Which of the hub's folders spend one limit; none are told before the accounts are read: a key looks like a sign-in till then. */
function hubGroups(ctx: StatsContext, hub: ReturnType<StatsContext['machineLink']['hubAccounts']>): string[][] {
  if (!ctx.account.ready) return []
  return limitGroups(hubFolders(ctx.homes.list(), hub, {
    sameAs: (key) => ctx.limits.sameAs(key),
    pool: (key) => ctx.limits.limits(key)?.pool,
    byKey: ctx.spendsByKey,
    longToken: (key) => ctx.account.longToken(key) !== undefined,
    needsLogin: (key) => ctx.account.needsLogin(key),
  }))
}

export function wireStats(ctx: StatsContext): StatsReader {
  const reader = new StatsReader(
    ctx.tally.reader,
    () => Object.fromEntries(Object.entries(firstByKey(ctx.configStore.current)).map(([key, project]) => [key, ctx.configStore.current.projects[project]!])),
    () => ctx.configStore.current.stats,
    (key) => ctx.pinnedCheckpoint(firstByKey(ctx.configStore.current)[key]),
    () => [...new Set(Object.entries(ctx.configStore.current.settings).filter(([, settings]) => settings.testProject).map(([id]) => ctx.configStore.current.keys[id]!))],
    undefined,
    // Asked only by a filter by machine, from the page: the link is wired by then.
    () => ctx.machineLink.machines.own(),
    (id) => {
      const config = ctx.configStore.current
      const key = config.keys[id]
      return key === undefined ? null : { key, norms: config.settings[id]?.leaks ?? config.stats.leaks, choices: ctx.leakChoices.of(id) }
    },
    // The stored attribution (BTN-2039) is written into the database this service collects into.
    {
      writer: () => ctx.tally.writer(),
      log: (line) => console.log(line),
      // Asked only once a run ended or a machine posted: the link is wired by then.
      accounts: () => {
        const hub = ctx.machineLink.hubAccounts()
        return limitAccounts(hub, ctx.machineLink.network.mirrors().map(([machine, mirror]) => [machine, mirror.facts()] as const), hubGroups(ctx, hub))
      },
    },
    // A read may come before the link is wired: the folders join the answers' cache key, so the next read takes them.
    () => {
      const projects = firstByKey(ctx.configStore.current)
      const keys = new Map(Object.entries(projects).map(([key, project]) => [project, key]))
      return (ctx.machineLinked?.network.projectFolders() ?? []).flatMap(({ machine, project, folder }) => {
        const key = keys.get(project)
        return key === undefined ? [] : [{ key, machine, folder }]
      })
    },
  )
  reader.chatFaces = (chats) => chatFaces(ctx.db, chats)
  return reader
}

export function applyTally(ctx: StatsContext): Promise<void> {
  ctx.tallyRestarts = ctx.tallyRestarts
    .then(async () => {
      const key = tallyKey(ctx.tallyMode(), process.env)
      if (key === ctx.tallyRuns) return
      ctx.tallyRuns = key
      await ctx.tally.stop()
      ctx.tally = ctx.newTally()
      ctx.stats.setReader(ctx.tally.reader)
      ctx.tally.start()
      console.log('tally: the stats mode or database changed, the collector starts anew')
      ctx.hub.broadcastSoon('state', ctx.getState)
    })
    .catch((error: unknown) => console.error(`tally: ${(error as Error).message}`))
  return ctx.tallyRestarts
}

export async function envChanged(ctx: StatsContext, changed: string[]): Promise<void> {
  console.log(`env: ${changed.join(', ')} changed in .env`)
  const targets = envTargets(changed)
  if (targets.accounts) {
    ctx.homes.setRoots(accountsRoot(process.env), codexAccountsRoot(process.env), openCodeAccountsRoot(process.env), copilotAccountsRoot(process.env))
    ctx.account.refresh()
    ctx.limits.refresh()
    void ctx.owners.scan()
  }
  if (targets.guard) ctx.applyGuard()
  if (targets.listen) await ctx.rebind()
  if (targets.tally) await ctx.applyTally()
  ctx.dispatcher.check()
  ctx.hub.broadcastSoon('state', ctx.getState)
}
