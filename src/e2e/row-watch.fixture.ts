import { chainBlocks } from '../../web/src/state.js'
import { PROJECT_ID, type Harness } from './service.fixture.js'

/**
 * The page's row of a chain task and its session, for a scenario that calls `look` on every step of the clock (BTN-1834):
 * `seen` — the row lamps while the task's ended session waited and the task was not done yet.
 */
export function rowWatch(run: Harness, task: string) {
  const row = () => chainBlocks(run.service.getState(), PROJECT_ID).find((block) => block.id === task)
  const session = () => run.service.getState().sessions.find((each) => each.task === task)
  const seen: string[] = []
  return {
    row,
    session,
    seen,
    look(): void {
      const lamp = row()?.lamp
      if (session()?.lamp === 'waiting' && lamp !== undefined && lamp !== 'done') seen.push(lamp)
    },
  }
}
