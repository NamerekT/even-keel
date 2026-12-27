import { runSettings } from '../config.js'
import { cannotRun, namedBlock } from '../machine/block-names.js'
import { fail, type Notice } from '../notice/notice.js'
import type { ServiceContext } from '../service.js'
import type { RunSettings } from '../sessions/launch.js'
import { runLevelOf, type MachineLevels } from '../sessions/runs.js'

type LevelContext = Pick<ServiceContext, 'configStore' | 'machineLink'>

/**
 * The project's run settings as the hub keeps a task's run against them: with `varies` where a machine of the project's
 * list has a level of its own (BTN-2106).
 */
export function hubRunSettings(ctx: LevelContext, project: string): RunSettings {
  const { network, runLevels } = ctx.machineLink
  return { ...runSettings(ctx.configStore.current, project), ...(runLevels.varies(project, network.listedOf(project)) && { varies: true as const }) }
}

/**
 * Saves a machine's level as the page sends it: a profile of the settings and an account folder of the hub, or one the
 * machine told of, which it takes by name (BTN-2617).
 */
export async function saveRunLevel(ctx: LevelContext & Pick<ServiceContext, 'hasAccount'>, machine: string, project: string | null, raw: Record<string, unknown>): Promise<void> {
  const level = runLevelOf(raw, ctx.configStore.current.profiles)
  const { account } = level
  const there = () => ctx.machineLink.network.signIns().find((each) => each.machine === machine)?.accounts ?? []
  if (account !== null && !ctx.hasAccount(account.provider, account.key) && !there().some((each) => each.agent === account.provider && each.key === account.key)) throw fail('account.unknown', { key: account.key })
  await ctx.machineLink.network.setLevel(machine, project, level)
}

/** What the page shows of the levels: each machine's, and by machine and project why the machine takes none of its tasks. */
export interface RunLevelsView {
  runLevels: Record<string, MachineLevels>
  runBlocks: Record<string, Record<string, Notice>>
}

/**
 * A machine off the link shows no reason: its last facts may be of a level changed since. The reason is that of a task
 * with no run of its own.
 */
export function runLevelsView(ctx: LevelContext): RunLevelsView {
  const { network, runLevels, machines } = ctx.machineLink
  const own = machines.own()
  const runBlocks: Record<string, Record<string, Notice>> = {}
  for (const project of Object.keys(ctx.configStore.current.projects)) {
    for (const machine of network.listedOf(project)) {
      if (machine === own || !network.connected(machine)) continue
      const block = network.port(machine)?.launchBlock(project, '')
      if (cannotRun(block)) (runBlocks[machine] ??= {})[project] = namedBlock(block, { id: machine, name: network.names()[machine] ?? machine, own: false }, [])!
    }
  }
  return { runLevels: runLevels.all(), runBlocks }
}
