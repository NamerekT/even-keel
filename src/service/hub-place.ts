import { projectOfRepo } from '../projects/check.js'
import type { HubPlace } from './machine-pool.js'
import type { HostingContext } from './hosting.js'

/** The hub's own machine as a place a project is connected to (BTN-2726): its folder is the project's `repo`. */
export function hubPlace(ctx: Pick<HostingContext, 'machineLink' | 'configStore' | 'writes'>): HubPlace {
  const network = () => ctx.machineLink.network
  const own = () => ctx.machineLink.machines.own()
  const save = async (project: string, folder: string) => {
    ctx.configStore.saveRepo(project, folder)
    await ctx.writes.settled()
  }
  return {
    name: () => network().names()[own()] ?? own(),
    folders: () => ctx.machineLink.ownFolders,
    taken: (project, folder) => {
      const holder = projectOfRepo(ctx.configStore.raw(), folder, process.platform)
      return holder !== undefined && holder !== project
    },
    watchClone: (project, show) => network().watchClone(own(), project, show),
    record: async (project, folder) => {
      const before = ctx.configStore.current.projects[project]!
      const row = (await network().pool(project)).machines.find((each) => each.id === own())
      // Turned off first: the hub takes the project's tasks only once its folder has passed the checks.
      await network().setEnabled(project, own(), false)
      await save(project, folder)
      return async () => {
        await save(project, before)
        if (row === undefined) await network().unplace(own(), project)
        else if (row.enabled) await network().setEnabled(project, own(), true)
      }
    },
  }
}
