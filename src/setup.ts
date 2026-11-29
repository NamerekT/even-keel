import type { TallyMode } from './stats/mode.js'

/**
 * The setup's steps that can be gone past with no setting of their own to tell it (BTN-1023): a skip of Git, Tracker or
 * Stats, and the update check, whose `updates.check` is on by default. `setupPassed` keeps them, and the Start step's
 * pick, `quick` or `advanced` (BTN-1885): Quick adds every step it closed itself, Git and Agent among them, so its line
 * keeps the steps it left to the person. `phone` is the step BTN-1885 took out, kept so an older config still reads.
 */
export const PASSABLE_STEPS = ['phone', 'git', 'agent', 'tracker', 'updates', 'stats', 'quick', 'advanced'] as const
export type PassableStep = (typeof PASSABLE_STEPS)[number]

/**
 * The first run (BTN-310): the stats are not chosen and there is no project yet. The page walks its setup (`/setup`),
 * whose last setting is the stats, and the service asks GitHub for no release meanwhile: the setup asks whether to.
 */
export function firstRun(tally: TallyMode | null, projects: number): boolean {
  return tally === null && projects === 0
}
