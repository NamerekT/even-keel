import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { openCodeAccountsRoot } from '../account/homes.js'
import { modelOf, slotProvider } from '../agent/model-slots.js'
import { DEFAULT_PROVIDER, EFFORTS, isProvider } from '../agent/providers.js'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { folderVendor } from '../opencode/home.js'
import { OPENCODE } from '../opencode/name.js'
import { freeName, MAX_PROFILE_NAME, NO_PROFILE, sameProfile, type ProfileFields, type RunProfile } from '../sessions/profiles.js'
import { isEmptyRun, taskRun, type TaskRun } from '../sessions/runs.js'
import { DEFAULT_ACCOUNTS, DEFAULT_MODELS } from '../settings/defaults.js'
import { runLabelText } from '../tracker/model.js'
import { isRecord } from './projects.js'

/** The settings the launch profiles replaced (BTN-2104): a config older than v42 and a database older than step 95 have them. */
export const MOVED_KEYS = ['models', 'modelPrompts', 'autoCompactWindow', 'codexAutoCompactWindow', 'openCodeAutoCompactWindow'] as const

const WINDOWS: Readonly<Record<string, (typeof MOVED_KEYS)[number]>> = { [CLAUDE]: 'autoCompactWindow', [CODEX]: 'codexAutoCompactWindow', [OPENCODE]: 'openCodeAutoCompactWindow' }

/** The OpenCode provider an account folder is signed in to (`folderVendor`); `null` — not known. */
export type VendorOf = (account: string) => string | null

/** By the folder under OpenCode's root, where every account of it is; one that is gone counts as not signed in. */
export const openCodeVendorOf = (env: NodeJS.ProcessEnv): VendorOf => (account) => folderVendor(join(openCodeAccountsRoot(env), account))

/** A task's run of before the profiles. */
export interface OldRun {
  provider: string | null
  model: string | null
  effort: string | null
  machines?: string[]
}

export interface ProfilesMove {
  /** The config with profiles in place of `MOVED_KEYS`. */
  config: Record<string, unknown>
  /** The run of a project's task that launches it as the old one did; `null` — it says nothing over the project. */
  runOf: (project: string, run: OldRun) => TaskRun | null
}

interface Level {
  provider: string
  account: string | undefined
  fields: ProfileFields
}

/** The old settings of a level, its own over the shared ones. */
interface OldSettings {
  provider: string
  models: Record<string, string>
  accounts: Record<string, string>
  windows: Record<string, number | null>
}

const namesOf = (raw: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(isRecord(raw) ? raw : {}).flatMap(([key, value]) => (typeof value === 'string' && value.trim() !== '' ? [[key, value.trim()]] : [])))

function settingsOf(raw: Record<string, unknown>, above: OldSettings): OldSettings {
  const provider = typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : ''
  return {
    provider: isProvider(provider) ? provider : above.provider,
    models: { ...above.models, ...namesOf(raw.models) },
    accounts: { ...above.accounts, ...namesOf(raw.accounts) },
    windows: Object.fromEntries(Object.entries(WINDOWS).map(([agent, key]) => [agent, raw[key] === undefined ? above.windows[agent]! : (raw[key] as number | null)])),
  }
}

/** Whether a key of `modelPrompts` is of the model: `<provider> | <model>` where only `*` is special, or a bare provider. */
export function promptMatches(pattern: string, provider: string, model: string | null): boolean {
  const matches = (part: string, value: string) =>
    new RegExp(`^${part.split('*').map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'is').test(value)
  const parts = pattern.split('|').map((part) => part.trim())
  if (parts.length > 2 || parts.some((part) => part === '')) return false
  return matches(parts[0]!, provider) && (parts[1] === undefined || (model !== null && matches(parts[1], model)))
}

/**
 * The launch profiles of a config from before them, so that every session starts as it did (BTN-2104): the model, the
 * window and the prompts Even Keel and each project ended up with become named profiles, each combination once, and so
 * does each other model of the shared settings. A project names a profile and an account only where its own differ from
 * the shared ones; an account of another agent than the project's goes to the runs of its tasks on that agent.
 */
export function profilesMove(raw: Record<string, unknown>, vendorOf: VendorOf, newId: () => string = randomUUID): ProfilesMove {
  const prompts = Object.entries(namesOf(raw.modelPrompts))
  const shared = settingsOf(raw, { provider: DEFAULT_PROVIDER, models: { ...DEFAULT_MODELS }, accounts: { ...DEFAULT_ACCOUNTS }, windows: { [CLAUDE]: null, [CODEX]: null, [OPENCODE]: null } })

  const fieldsOf = (settings: OldSettings, provider: string, named: string | null = null): ProfileFields => {
    const account = settings.accounts[provider]
    const model = named ?? modelOf(settings.models, provider, provider === OPENCODE && account !== undefined ? vendorOf(account) : null) ?? null
    const prompt = prompts.filter(([pattern]) => promptMatches(pattern, provider, model)).map(([, text]) => text).join('\n\n')
    return { provider, model, effort: null, window: settings.windows[provider] ?? null, prompt: prompt === '' ? null : prompt }
  }
  const levelOf = (settings: OldSettings): Level => ({ provider: settings.provider, account: settings.accounts[settings.provider], fields: fieldsOf(settings, settings.provider) })

  const profiles: RunProfile[] = []
  const profileFor = (fields: ProfileFields): string => {
    const known = profiles.find((each) => sameProfile(each, fields))
    if (known !== undefined) return known.id
    // Named at the end: a name says what tells the profile from the others of its model.
    const made = { id: newId(), name: '', ...fields }
    profiles.push(made)
    return made.id
  }

  const hub = levelOf(shared)
  const profile = profileFor(hub.fields)
  for (const [slot, model] of Object.entries(shared.models)) if (isProvider(slotProvider(slot))) profileFor(fieldsOf(shared, slotProvider(slot), model))
  for (const provider of Object.keys(namesOf(raw.accounts))) {
    if (isProvider(provider) && !profiles.some((each) => each.provider === provider)) profileFor(fieldsOf(shared, provider))
  }

  const settings = new Map<string, OldSettings>()
  const projects = !Array.isArray(raw.projects) ? raw.projects : raw.projects.map((project: unknown) => {
    if (!isRecord(project)) return project
    const own = settingsOf(project, shared)
    if (typeof project.id === 'string') settings.set(project.id, own)
    const level = levelOf(own)
    const { provider: _provider, accounts: _accounts, ...rest } = withoutMoved(project)
    const invalid = project.provider !== undefined && (typeof project.provider !== 'string' || !isProvider(project.provider.trim().toLowerCase()))
    const ownAccount = invalid ? { provider: project.provider } : level.provider === hub.provider && level.account === hub.account ? {} : { provider: level.provider, ...(level.account !== undefined && { accounts: { [level.provider]: level.account } }) }
    return { ...rest, ...ownAccount, ...(!sameProfile(level.fields, hub.fields) && { profile: profileFor(level.fields) }) }
  })

  for (const [index, name] of movedNames(profiles).entries()) profiles[index]!.name = name

  const runOf = (project: string, run: OldRun): TaskRun | null => {
    const own = settings.get(project) ?? shared
    const level = levelOf(own)
    const provider = run.provider ?? level.provider
    const effort = run.effort !== null && (run.provider === null || EFFORTS[provider]?.includes(run.effort) === true) ? run.effort : null
    const fields = run.provider === null ? level.fields : fieldsOf(own, provider, run.model)
    const account = own.accounts[provider]
    const moved = taskRun({
      ...(sameProfile(fields, level.fields) ? NO_PROFILE : fields),
      effort,
      account: provider === level.provider || account === undefined ? null : { provider, key: account },
      ...(run.machines !== undefined && run.machines.length > 0 && { machines: run.machines }),
    })
    return isEmptyRun(moved) ? null : moved
  }
  return { config: { ...withoutMoved(raw), profiles, profile, ...(projects !== undefined && { projects }) }, runOf }
}

const PROMPT_START = 25

/** What may tell two profiles of one name apart, by what matters most: the model's route, the window, the prompt. */
const TELLS: ((fields: ProfileFields) => string | null)[] = [
  ({ model }) => (model?.includes('/') === true ? model.slice(0, model.lastIndexOf('/')) : null),
  ({ window }) => (window === null ? null : window % 1_000_000 === 0 ? `${window / 1_000_000}M` : window % 1_000 === 0 ? `${window / 1_000}k` : String(window)),
  ({ prompt }) => (prompt === null ? null : startOf(prompt.replace(/\s+/g, ' ').trim())),
]

/** The first words of a text, within `PROMPT_START` characters. */
function startOf(text: string): string {
  if (text.length <= PROMPT_START) return text
  const words = text.slice(0, PROMPT_START + 1).lastIndexOf(' ')
  return `${text.slice(0, words > 0 ? words : PROMPT_START)}…`
}

/**
 * The names of the moved profiles (BTN-2114): the agent and the model without its route, as a run label has them, and
 * after them, only where another profile has the same, what tells the two apart.
 */
export function movedNames(profiles: readonly ProfileFields[]): string[] {
  const baseOf = ({ provider, model }: ProfileFields) => runLabelText({ provider: provider!, model: model === null ? null : model.slice(model.lastIndexOf('/') + 1) })
  const tailOf = (own: ProfileFields) => {
    let like = profiles.filter((each) => baseOf(each).toLowerCase() === baseOf(own).toLowerCase())
    return TELLS.flatMap((tell) => {
      const told = tell(own)
      const same = like.filter((each) => tell(each) === told)
      if (same.length === like.length) return []
      like = same
      return told === null ? [] : [` · ${told}`]
    }).join('')
  }
  return profiles.reduce<{ name: string }[]>((named, each) => {
    const tail = tailOf(each).slice(0, MAX_PROFILE_NAME / 2)
    return [...named, { name: freeName(named, `${baseOf(each).slice(0, MAX_PROFILE_NAME - tail.length)}${tail}`) }]
  }, []).map(({ name }) => name)
}

function withoutMoved(level: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...level }
  for (const key of MOVED_KEYS) delete rest[key]
  return rest
}
