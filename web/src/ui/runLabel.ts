import { runProfile } from '../../../src/sessions/launch.js'
import { profileOf, type ProfileFields } from '../../../src/sessions/profiles.js'
import { profileText, type TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { folderLabel } from '../accountName.js'
import { shortModel } from './modelLabel.js'

const EFFORT_BARS: ReadonlyMap<string, number> = new Map([['minimal', 1], ['low', 1], ['medium', 2], ['high', 3], ['xhigh', 4], ['max', 5]])

/** How many of the effort scale's five bars an effort fills; `null` — no scale: no effort, `none` or a word not known. */
export function effortLevel(effort: string | null): number | null {
  return effort === null ? null : EFFORT_BARS.get(effort) ?? null
}

/** What a run's tag shows: the agent, the model and the effort, and by name the profile and the account they came from. */
export interface RunLook extends Pick<ProfileFields, 'provider' | 'model' | 'effort'> {
  /** The agent it runs on where that is not the profile's own (`taskRunLook`, BTN-2114): shown in place of `provider`, which the model is written for. */
  agent?: string
  profile?: string
  account?: string
}

/** The run as one line of text, under the agent its tag names. */
export const runText = (run: RunLook): string => profileText({ provider: run.agent ?? run.provider, model: run.model, effort: run.effort })

/** What a search looks for a run in: its text, and its profile and account by name. */
export const runSearchText = (run: RunLook): string => [runText(run), run.profile ?? '', run.account ?? ''].join('\n')

/** A task's own run as its tag shows it, its named profile's fields filled in; `null` — it has none, or machines alone. */
export function runLookOf(run: TaskRun | null | undefined, state: { config: Pick<EvenKeelState['config'], 'profiles'>; account?: EvenKeelState['account'] }): RunLook | null {
  if (run == null) return null
  const own = runProfile(run, state.config.profiles)
  const named = profileOf(state.config.profiles, run.profile)
  const look: RunLook = {
    provider: own?.provider ?? run.account?.provider ?? null,
    model: own?.model ?? null,
    effort: own?.effort ?? null,
    ...(named !== undefined && { profile: named.name }),
    ...(run.account !== null && { account: folderLabel(state.account, run.account.key) }),
  }
  return look.provider === null && look.effort === null && named === undefined ? null : look
}

/**
 * The parts of a run as its tag shows them: the provider capitalised as `profileText` writes it, the model's short name
 * (`shortModel`). A model `missing` (`state.missingModels`) lists for its provider stays as written and is `missing`
 * (BTN-2042): dressed up, a wrong `claude-sonnet-5-5` would read the same as Copilot's right `claude-sonnet-5.5`.
 */
export function runView(run: RunLook, missing?: Record<string, string[]>): { provider: string | null; model: string | null; effort: string | null; missing: boolean } {
  const agent = run.agent ?? run.provider
  const provider = agent === null ? null : profileText({ provider: agent, model: null, effort: null })
  const lacks = run.provider !== null && run.model !== null && (missing?.[run.provider]?.includes(run.model) ?? false)
  return { provider, model: run.model === null ? null : lacks ? run.model : shortModel(run.model).name, effort: run.effort, missing: lacks }
}
