import { trackerKeysOf } from '../config.js'
import { dropTaskRun, loadTaskRuns, saveTaskRun } from '../sessions/runs-store.js'
import { inTransaction, type Db } from '../storage/database.js'
import { openCodeVendorOf, profilesMove, type VendorOf } from '../storage/profiles-move.js'
import { dropStateValue, stateValue } from '../storage/service-state.js'
import { ADAPTERS } from '../tracker/adapters.js'
import { fileOf, fileRows } from './file.js'
import type { SettingRow } from './resolve.js'
import { readSettings, saveSettings } from './store.js'

/**
 * The second half of database step 95 (BTN-2104): the rows it put aside as `profiles.pending` become launch profiles,
 * and the tasks' runs follow (`profilesMove`). In one transaction with the mark dropped, so a start that fails on the
 * way does it again.
 */
export async function movePendingProfiles(db: Db, log: (line: string) => void, vendorOf: VendorOf = openCodeVendorOf(process.env)): Promise<void> {
  if ((await stateValue(db, 'profiles.pending')) === undefined) return
  const moved = await inTransaction(db, async (tx) => {
    const pending = (await stateValue(tx, 'profiles.pending')) as SettingRow[]
    const { records, rows } = await readSettings(tx)
    const { config, runOf } = profilesMove(fileOf({ records, rows: [...rows, ...pending] }), vendorOf)
    await saveSettings(tx, fileRows(config, trackerKeysOf(ADAPTERS)), 'service')
    const runs = await loadTaskRuns(tx)
    for (const { project, task, provider, model, effort, machines } of runs) {
      const run = runOf(project, { provider, model, effort, machines })
      await (run === null ? dropTaskRun(tx, project, task) : saveTaskRun(tx, { project, task, ...run }))
    }
    await dropStateValue(tx, 'profiles.pending')
    return { profiles: (config.profiles as unknown[]).length, runs: runs.length }
  })
  log(`config: the models, their prompts and the compaction windows became ${moved.profiles} launch profiles, the runs of ${moved.runs} tasks follow`)
}
