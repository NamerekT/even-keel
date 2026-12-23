import { projectLabel } from '../config.js'
import type { ServerDeps } from '../server-control.js'
import type { ServiceContext } from '../service.js'

type OffersContext = Pick<ServiceContext, 'configStore' | 'getState' | 'hub' | 'siteOffers'>

/** The page's words on the hint of a local site (BTN-2225); a project no longer here is passed over. */
export function siteOffersControl(ctx: OffersContext): NonNullable<ServerDeps['siteOffers']> {
  const known = (project: string) => ctx.configStore.current.projects[project] !== undefined
  const changed = () => ctx.hub.broadcastSoon('state', ctx.getState)
  return {
    see: async (project, place) => {
      if (known(project) && (await ctx.siteOffers.see(project, place))) changed()
    },
    close: async (project) => {
      if (!known(project) || !(await ctx.siteOffers.close(project))) return
      console.log(`page: the hint of a local site is closed in ${projectLabel(ctx.configStore.current, project)}`)
      changed()
    },
  }
}
