import { CLAUDE } from '../claude/name.js'
import type { MachineTemp } from '../machine/services.js'
import { cleanTempFolders, listTempFolders, type TempHome } from '../sessions/job-temp.js'
import { processPlaces } from '../sessions/process-places.js'
import type { MachineContext } from './machine-context.js'

export type MachineTempContext = Pick<MachineContext, 'agents' | 'agentsRead' | 'homes'>

/** The machine's side of the temporary folders' cleanup (BTN-2487): every Claude account folder of it. */
export function wireMachineTemp(ctx: MachineTempContext, places: () => Promise<string[]> = processPlaces): MachineTemp {
  const homes = (): TempHome[] => ctx.homes.list().filter((home) => home.agent === CLAUDE).map(({ key, dir }) => ({ key, dir }))
  return {
    list: () => listTempFolders(homes()),
    clean: async (targets) => {
      // Before the first read of the sessions every one of them looks gone (BTN-646).
      if (!ctx.agentsRead) return
      const { folders, files, bytes, left } = await cleanTempFolders(homes(), targets, { agents: ctx.agents, places })
      if (files > 0) console.log(`cleanup: freed ${Math.round(bytes / 1_048_576)} MB of temporary files of ${folders} sessions (${files} files)`)
      if (left.length > 0) console.warn(`cleanup: ${left.length} temporary files of sessions could not be removed, ${left[0]} among them; the next cleanup tries again`)
    },
  }
}
