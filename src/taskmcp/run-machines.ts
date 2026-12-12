import { EditRefused } from '../tracker/editor.js'
import { profileText, type RunPatch, type TaskRun } from '../sessions/runs.js'

/** A machine of a project's pool as the tasks tools name it (BTN-1623). */
export interface PoolMachine {
  id: string
  name: string
}

/**
 * The patch with its `machines` named by id (`docs/machines/pool.md`, "A task pinned to machines"): each given name or id is
 * a machine of the pool, the name in any case; another is refused with the pool's names. An empty list clears the pin.
 */
export function pinnedPatch(patch: RunPatch, pool: readonly PoolMachine[]): RunPatch {
  if (patch.machines === undefined || patch.machines === null) return patch
  if (patch.machines.length === 0) return { ...patch, machines: null }
  const ids = patch.machines.map((given) => {
    const wanted = given.trim()
    const found = pool.find((each) => each.id === wanted) ?? pool.find((each) => each.name.toLowerCase() === wanted.toLowerCase())
    if (found !== undefined) return found.id
    const names = pool.map((each) => each.name).join(', ')
    throw new EditRefused(`"${wanted}" is no machine of the project's pool${names === '' ? '' : ` (${names})`}`)
  })
  return { ...patch, machines: [...new Set(ids)] }
}

/** How many of the nearest models a warning names. */
const NEAREST_SHOWN = 5

/**
 * The warning of a write whose run model, its own or its profile's, the provider's account does not have (BTN-2042): the
 * task is kept as written, and the agent fixes the model with one short call instead of resending the whole batch.
 */
export function missingModelLine(key: string, { provider, model }: Pick<TaskRun, 'provider' | 'model'>, nearest: readonly string[], named = false): string {
  const agent = profileText({ provider, model: null, effort: null })
  // A named profile is other tasks' too: the fix gives this one its own fields.
  const fix = nearest.length === 0 ? '' : `; fix: task_update("${key}", run: {${named ? `provider: "${provider}", ` : ''}model: "${nearest[0]}"})`
  return `warning: the ${agent} account of the project has no model ${model}, nearest: ${nearest.slice(0, NEAREST_SHOWN).join(', ') || 'none listed'}${fix}`
}

/** The names a run's line shows in place of the ids; one the hub no longer has stays an id. */
export interface RunNames {
  machine(id: string): string
  profile(id: string): string
}

/** The run in a line of the card's head: its profile or its own fields, its account and the machines it is pinned to. */
export function runLine(run: TaskRun, names: RunNames): string {
  // A change kept before BTN-2104 has only a provider, a model, an effort and the machines.
  const { profile = null, account = null, window = null, prompt = null, machines = [] } = run as Partial<TaskRun>
  const own = [profileText(run), ...(window === null ? [] : [`window ${window}`]), ...(prompt === null ? [] : ['own prompt'])]
  const parts = [
    ...(profile === null ? own : [`profile "${names.profile(profile)}"`]),
    ...(account === null ? [] : [`account ${account.key}`]),
    ...(machines.length === 0 ? [] : [`machines ${machines.map((id) => names.machine(id)).join(', ')}`]),
  ]
  return parts.filter((part) => part !== '').join(' · ')
}
