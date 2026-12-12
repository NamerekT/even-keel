import { EFFORTS } from '../../../src/agent/providers.js'
import type { Notice } from '../../../src/notice/notice.js'
import { freeName, profileFields, type ProfileFields, type RunProfile } from '../../../src/sessions/profiles.js'
import { countFrom } from '../ui/tokens.js'

/** The profile editor's fields as they are typed; `''` is "from the level above", for the model — the agent's default. */
export interface ProfileDraft {
  name: string
  provider: string
  model: string
  effort: string
  window: string
  prompt: string
}

export const draftOf = (fields: ProfileFields, name: string): ProfileDraft => ({
  name,
  provider: fields.provider ?? '',
  model: fields.model ?? '',
  effort: fields.effort ?? '',
  window: fields.window === null ? '' : String(fields.window),
  prompt: fields.prompt ?? '',
})

const textOr = (text: string): string | null => (text.trim() === '' ? null : text.trim())

/** The fields to save; `undefined` — the window is not a count. */
export function fieldsOf(draft: ProfileDraft): ProfileFields | undefined {
  const window = countFrom(draft.window, 1)
  if (window === undefined) return undefined
  return { provider: textOr(draft.provider), model: draft.provider === '' ? null : textOr(draft.model), effort: textOr(draft.effort), window, prompt: textOr(draft.prompt) }
}

/** The levels of effort the agent takes; with no agent — those of any. */
export const effortsFor = (provider: string): readonly string[] => (provider === '' ? [...new Set(Object.values(EFFORTS).flat())] : (EFFORTS[provider] ?? []))

/** Another agent: its models are named its own way, so the model goes; the effort stays where the new agent takes it. */
export const withAgent = (draft: ProfileDraft, provider: string): ProfileDraft =>
  provider === draft.provider ? draft : { ...draft, provider, model: '', effort: effortsFor(provider).includes(draft.effort) ? draft.effort : '' }

export type ProfileField = 'name' | 'model' | 'effort' | 'window' | 'prompt'

const FIELDS: Record<string, ProfileField> = {
  'profile.name': 'name',
  'profile.nameTaken': 'name',
  'run.unknownProvider': 'model',
  'run.modelWithoutProvider': 'model',
  'profile.noModel': 'model',
  'profile.modelUnlisted': 'model',
  'run.unknownEffort': 'effort',
  'profile.window': 'window',
  'profile.windowOver': 'window',
  'profile.placeholder': 'prompt',
}

/** The field a refusal of the service is about; `null` — none, the window says it as a whole. */
export const fieldOfNotice = (notice: Notice): ProfileField | null => FIELDS[notice.code] ?? null

/** A copy to edit: the same fields under a free name. */
export const copyOf = (profile: RunProfile, profiles: readonly RunProfile[]): { name: string; fields: ProfileFields } => ({ name: freeName(profiles, profile.name), fields: profileFields(profile) })
