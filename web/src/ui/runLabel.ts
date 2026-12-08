import { taskRunText, type TaskRun } from '../../../src/sessions/runs.js'
import { shortModel } from './modelLabel.js'

const EFFORT_BARS: ReadonlyMap<string, number> = new Map([['minimal', 1], ['low', 1], ['medium', 2], ['high', 3], ['xhigh', 4], ['max', 5]])

/** How many of the effort scale's five bars an effort fills; `null` — no scale: no effort, `none` or a word not known. */
export function effortLevel(effort: string | null): number | null {
  return effort === null ? null : EFFORT_BARS.get(effort) ?? null
}

/**
 * The parts of a run as its tag shows them: the provider capitalised as `taskRunText` writes it, the model's short name
 * (`shortModel`). A model `missing` (`state.missingModels`) lists for its provider stays as written and is `missing`
 * (BTN-2042): dressed up, a wrong `claude-sonnet-5-5` would read the same as Copilot's right `claude-sonnet-5.5`.
 */
export function runView(run: TaskRun, missing?: Record<string, string[]>): { provider: string | null; model: string | null; effort: string | null; missing: boolean } {
  const provider = run.provider === null ? null : taskRunText({ provider: run.provider, model: null, effort: null })
  const lacks = run.provider !== null && run.model !== null && (missing?.[run.provider]?.includes(run.model) ?? false)
  return { provider, model: run.model === null ? null : lacks ? run.model : shortModel(run.model).name, effort: run.effort, missing: lacks }
}
