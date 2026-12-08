import { projectLabel } from '../config.js'
import { applyLeaks, leakServers, type LeakApplyDeps } from '../leaks/apply.js'
import type { LeakApplyItem, LeakServer, LoadKind } from '../stats/leaks.js'
import type { ServiceContext } from '../service.js'
import { trackerServer } from './hub-brief.js'

type LeakContext = Pick<ServiceContext, 'briefOn' | 'configStore' | 'getState' | 'hub' | 'leakChoices' | 'packages'>

function depsOf(ctx: LeakContext): LeakApplyDeps {
  return {
    choices: ctx.leakChoices,
    owners: (project) => ctx.packages.serverOwners(project),
    trackerServers: (project) => {
      const tracker = trackerServer(ctx.configStore.current, ctx.briefOn, project)
      return tracker === undefined ? [] : [tracker.server, ...(tracker.also === undefined ? [] : [tracker.also])]
    },
    turnOff: (project, pkg) => ctx.packages.choose(project, pkg, 'off'),
    hiddenSkills: () => ctx.configStore.current.hiddenSkills,
    hideSkills: (names) => ctx.configStore.saveHiddenSkills(names),
  }
}

export function projectLeakServers(ctx: LeakContext, project: string): Record<string, LeakServer> {
  return leakServers(depsOf(ctx), project)
}

/** The "Connected but barely used" window's "Apply" (BTN-2032). */
export async function applyProjectLeaks(ctx: LeakContext, project: string, items: LeakApplyItem[]): Promise<void> {
  await applyLeaks(depsOf(ctx), project, items)
  const label = projectLabel(ctx.configStore.current, project)
  console.log(`page: the Leaks choices of ${label}: ${items.map((item) => `${item.kind} ${item.name} ${item.action}`).join(', ')}`)
  ctx.hub.broadcastSoon('state', ctx.getState)
}

/** A postponed or kept item back to be judged, from the project's settings. */
export async function returnProjectLeak(ctx: LeakContext, project: string, kind: LoadKind, name: string): Promise<void> {
  if (await ctx.leakChoices.drop(project, kind, name)) console.log(`page: the Leaks choice of ${kind} ${name} in ${projectLabel(ctx.configStore.current, project)} is returned`)
  ctx.hub.broadcastSoon('state', ctx.getState)
}
