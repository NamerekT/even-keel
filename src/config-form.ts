import { isDeepStrictEqual } from 'node:util'
import type { BadgeSettings } from './badge/model.js'
import { badgeSettingsOf } from './badge/settings.js'
import { statusMovesOf, type StatusMoves } from './chain/moves.js'
import { DEFAULT_RULES, sameName, splitsMilestones, type ChainRules } from './chain/rules.js'
import { CI_KINDS } from './ci/model.js'
import { DEFAULT_BRANCH, DEFAULT_LANGUAGE, isPlainObject, parseConfig, readKeyOf, RULE_KEYS, withProjectSettings, type BrowserSites, type EvenKeelConfig } from './config.js'
import { pageHostOf } from './guard.js'
import type { NoticeKind } from './notice/kinds.js'
import { fail } from './notice/notice.js'
import type { NotifySettings } from './notify/model.js'
import { notifySettingsOf } from './notify/settings.js'
import { cleanRules } from './profiles/rules.js'
import { ruleKey, rulePatched, ruleSwitchesOf, type RuleFilePatch, type RuleRef } from './projects/ruleFiles.js'
import type { ReportSettings } from './reports/model.js'
import { reportSettingsOf } from './reports/settings.js'
import { neverRuns, NO_REFUSALS, type ModelRefusals } from './sessions/launch.js'
import { profileOf, profilesOf } from './sessions/profiles.js'
import { changesOf, type FormValue, type RowChange } from './settings/changes.js'
import { sharedRows, withRows, writeRows } from './settings/file.js'
import { withDefaultProfile } from './settings/profiles-form.js'
import { defaultOf } from './settings/registry.js'
import { checkRows, resolve, type Values } from './settings/resolve.js'
import type { ConfigView, FeedView, OwnKey, ProjectDraft, ProjectForm, SharedForm, TrackerChoice } from './state.js'
import type { TallyMode } from './stats/mode.js'
import { isLeakNorm, LEAK_NORM_KEYS, LEAK_NORM_LIMITS, type LeakNormKey } from './stats/leaks.js'
import { ADAPTERS } from './tracker/adapters.js'
import type { TrackerAdapter } from './tracker/source.js'
import type { UpdateSettings } from './updates/release.js'

type Adapters = Readonly<Record<string, Pick<TrackerAdapter, 'projectKey'>>>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const names = (list: string[]) => list.map((name) => name.trim()).filter((name) => name !== '')
/** A value of the form written against the setting's default. */
const value = (group: string, key: string, own: unknown, qualifier = ''): FormValue => ({ group, key, qualifier, value: own, fallback: defaultOf(key, qualifier) })

/** Even Keel's own values of the raw config, defaults filled in: what a project inherits. */
function sharedValues(raw: unknown, adapters: Adapters): Values {
  return resolve([], checkRows(sharedRows(raw), [], { trackers: Object.keys(adapters) })).shared
}

/** The forms of the settings: what the config ends up with, per project and shared. */
export function formsOf(config: EvenKeelConfig, adapters: Adapters = ADAPTERS): Pick<ConfigView, 'shared' | 'projects'> {
  const projects = Object.fromEntries(
    Object.entries(config.projects).map(([id, repo]): [string, ProjectForm] => [
      id,
      {
        ...config.settings[id]!,
        name: config.names[id] ?? null,
        repo,
        tracker: config.trackers[id]!,
        trackerProject: adapters[config.trackers[id]!]?.projectKey === undefined ? null : (config.trackerProjects[id] ?? null),
        slot: config.slots[id] ?? 0,
        color: config.colors[id] ?? null,
        brief: config.briefs[id]!,
        chain: config.rules[id]!,
        ownRules: Object.keys(config.ownRules[id] ?? {}) as (keyof ChainRules)[],
        ...(config.moves[id] === undefined ? {} : { moves: config.moves[id] }),
      },
    ]),
  )
  const { parallel, brief, chain, provider, profile, accounts, execution, cli, prompt, language, promptLanguage, hiddenSkills, browserRisky, browserAskForeign, browserAskRisky, browserAskSend, browserAskFiles, browserVideo, cacheTtl, contextHandoffs, keepWarm, chatSessions, attachmentLimit, defaultGit, setupPassed, cliCheck, switchOnLimit, claudeResets, ci, fillMilestone, landingHold, quietMinutes, wakeMinutes, allowedHosts, machinesAddress, memoryMirror, context, stats, dictation } = config
  const updates = { check: config.updates.check, notify: config.updates.notify }
  const backup = { dir: config.backup.dir, keep: config.backup.keep }
  const shared = {
    protection: config.protection,
    ...{ parallel, brief, chain, provider, profile, accounts, execution, cli, prompt },
    ...{ language, promptLanguage, hiddenSkills, browserRisky, browserAskForeign, browserAskRisky, browserAskSend, browserAskFiles, browserVideo, cacheTtl, contextHandoffs, keepWarm, chatSessions, attachmentLimit, defaultGit, setupPassed, cliCheck, switchOnLimit, claudeResets, ci, fillMilestone, landingHold, quietMinutes, wakeMinutes, allowedHosts, machinesAddress, memoryMirror, context, stats, updates, backup, dictation },
    notices: config.notices,
    ruleFiles: config.ruleFiles,
    notifications: config.notifications,
  }
  return { projects, shared }
}

/** The trackers a project may run on, Even Keel's own first (BTN-769): it needs no account. */
export function trackerChoices(adapters: Readonly<Record<string, Pick<TrackerAdapter, 'title' | 'projectKey' | 'own' | 'imports'>>> = ADAPTERS): TrackerChoice[] {
  const entries = Object.entries(adapters)
  const ordered = [...entries.filter(([, adapter]) => adapter.own === true), ...entries.filter(([, adapter]) => adapter.own !== true)]
  return ordered.map(([name, { title, projectKey, imports }]) => ({
    name,
    title,
    projectKey:
      projectKey === undefined
        ? null
        : { key: projectKey.key, example: projectKey.example, optional: projectKey.optional === true, alias: projectKey.alias === true },
    ...(imports === true ? { imports: true } : {}),
  }))
}

/** What the entry keeps of the tracker's project the form gives: nothing when blank, or when it only repeats the key it stands in for. */
function trackerValue(adapters: Adapters, tracker: string, given: string | null, key: string): string | undefined {
  const value = given?.trim() ?? ''
  if (value === '' || (adapters[tracker]?.projectKey?.alias === true && value === key)) return undefined
  return value
}

/**
 * The raw config with the project's entry set from the form. `base` is what the form started from: a value the form left
 * as it was keeps its key as written, even if the file changed since; a changed one is written only where it differs
 * from what the project would inherit, otherwise its key goes. `profile` — the rules of the tracker profile the project
 * runs on, which a rule key inherits before the shared one.
 */
export function withProjectForm(
  raw: unknown,
  id: string,
  form: ProjectForm,
  base: ProjectForm,
  profile: Partial<ChainRules> = {},
  adapters: Adapters = ADAPTERS,
): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const { projects } = config
  const index = Array.isArray(projects) ? projects.findIndex((each: unknown) => isPlainObject(each) && each.id === id) : -1
  if (index < 0) throw fail('config.unknownProject', { key: id })
  const list = projects as unknown[]
  const changed = (field: keyof ProjectForm | `own.${OwnKey}` | `browser.${BrowserSites}`) => {
    if (field === 'browser.own' || field === 'browser.allowed') {
      const key = field.slice('browser.'.length) as BrowserSites
      return !same(base.browser?.[key], form.browser?.[key])
    }
    if (!field.startsWith('own.')) return !same(base[field as keyof ProjectForm], form[field as keyof ProjectForm])
    const key = field.slice('own.'.length) as OwnKey
    return !same(base.own[key], form.own[key])
  }
  const shared = sharedValues(config, adapters)
  const rules = rulesOf(form.chain)
  const inherited = (key: string, own: unknown, fallback = shared[key]): FormValue => ({ group: key, key, qualifier: '', value: own, fallback })
  const values = [
    // Written even when it is the default, so that no change of the default moves the project (BTN-345).
    { group: 'tracker', key: 'tracker', qualifier: '', value: form.tracker },
    inherited('brief', form.brief),
    value('git', 'git', form.git),
    ...RULE_KEYS.map((rule) => inherited(`chain.${rule}`, rules[rule], profile[rule] !== undefined ? profile[rule] : shared[`chain.${rule}`])),
    { group: 'slot', key: 'slot', qualifier: '', value: form.slot === 0 ? undefined : form.slot },
    { group: 'color', key: 'color', qualifier: '', value: form.color ?? undefined },
  ]
  const rule = (group: string) => group.slice('chain.'.length) as keyof ChainRules
  const changedGroup = (group: string) => (group.startsWith('chain.') ? !same(base.chain[rule(group)], rules[rule(group)]) : changed(group as keyof ProjectForm))
  const entry = writeRows(withProjectSettings(list[index], form, changed), changesOf(id, values, changedGroup))

  if (changed('repo')) entry.repo = form.repo.trim()
  if (changed('name')) {
    const name = form.name?.trim() ?? ''
    if (name === '') delete entry.name
    else entry.name = name
  }
  if (changed('tracker') || changed('trackerProject')) {
    const own = adapters[form.tracker]?.projectKey?.key
    for (const { projectKey } of Object.values(adapters)) {
      if (projectKey !== undefined && projectKey.key !== own) delete entry[projectKey.key]
    }
    const value = trackerValue(adapters, form.tracker, form.trackerProject, String(entry.key))
    if (own !== undefined && value === undefined) delete entry[own]
    else if (own !== undefined) entry[own] = value
  }
  return { ...config, projects: list.map((each, at) => (at === index ? entry : each)) }
}

/** Where a project moves when its tasks went to another tracker (BTN-1074): the tracker, its place and the project's key. */
export interface TrackerMove {
  tracker: string
  trackerProject: string | null
  key: string
}

/**
 * The raw config with the project moved to another tracker, by the same rule as `withProjectForm`: `base` — the
 * project's form now, `profile` — the rules of the profile it moves to. The key is the one place this writes it.
 */
export function withTrackerMove(raw: unknown, id: string, move: TrackerMove, base: ProjectForm, profile: Partial<ChainRules> = {}, adapters: Adapters = ADAPTERS): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const list = Array.isArray(config.projects) ? (config.projects as unknown[]) : []
  if (!list.some((each) => isPlainObject(each) && each.id === id)) throw fail('config.unknownProject', { key: id })
  // The key first: a tracker place equal to the key is not written (`trackerValue`).
  const keyed = { ...config, projects: list.map((each) => (isPlainObject(each) && each.id === id ? { ...each, key: move.key.trim() } : each)) }
  return withProjectForm(keyed, id, { ...base, tracker: move.tracker, trackerProject: move.trackerProject }, base, profile, adapters)
}

/** The raw config with an entry for the wizard's draft appended: the record and only what differs from what the project would inherit. */
export function withNewProject(raw: unknown, draft: ProjectDraft, id: string, adapters: Adapters = ADAPTERS, refusals: ModelRefusals = NO_REFUSALS): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const shared = sharedValues(config, adapters)
  const entry: Record<string, unknown> = { id, key: draft.key.trim(), repo: draft.repo.trim() }
  const name = draft.name.trim()
  if (name !== '') entry.name = name
  const plain = draft.git === false
  const branch = draft.branch.trim()
  if (!plain && branch !== '' && branch !== DEFAULT_BRANCH) entry.branch = branch
  if (plain) entry.git = false
  entry.tracker = draft.tracker
  const own = adapters[draft.tracker]?.projectKey?.key
  const value = trackerValue(adapters, draft.tracker, draft.trackerProject, entry.key as string)
  if (own !== undefined && value !== undefined) entry[own] = value
  if (!plain && draft.slot > 0) entry.slot = draft.slot
  const profiles = profilesOf(config.profiles ?? [])
  const chosen = profileOf(profiles, config.profile as string | null | undefined)
  let shelf = profiles
  if (draft.provider != null && draft.provider !== shared.provider) {
    const { provider } = draft
    const account = parseConfig(raw, adapters).accounts[provider]
    entry.provider = provider
    if (account !== undefined) entry.accounts = { [provider]: account }
    // The project's account surely does not run the shared profile: the project needs one of its own agent.
    if (chosen !== undefined && neverRuns(chosen, { provider, key: account ?? '' }, refusals)) {
      shelf = withDefaultProfile(profiles, provider)
      entry.profile = shelf.find((each) => each.provider === provider)!.id
    }
  }
  const milestones = names(draft.milestones)
  if (milestones.length > 0) entry.chain = { requiredMilestones: milestones }
  const yielded = yieldedMilestones(config, draft, id, adapters)
  const before = (Array.isArray(config.projects) ? (config.projects as unknown[]) : []).map((each) => {
    const rules = isPlainObject(each) ? yielded[String(each.id)] : undefined
    if (!isPlainObject(each) || rules === undefined) return each
    return { ...each, chain: { ...(isPlainObject(each.chain) ? each.chain : {}), ...rules } }
  })
  const next = { ...config, ...(shelf !== profiles && { profiles: shelf }), projects: [...before, entry] }
  // Written, so that the color stays when a project before it goes and frees a lower one.
  const color = parseConfig(next, adapters).colors[id]
  if (color !== undefined) entry.color = color
  return next
}

type MilestoneRules = Partial<Pick<ChainRules, 'requiredMilestones' | 'excludedMilestones'>>

/**
 * What the projects on the draft's tracker project give up so that both split its tasks (BTN-306): by project, its
 * milestone rules with the draft's milestones taken out of its required ones, or, when it requires none, added to its
 * excluded ones. A project that splits with the draft already gives up nothing; one left requiring none is not changed,
 * and the config still refuses the pair.
 */
export function yieldedMilestones(raw: unknown, draft: ProjectDraft, id: string, adapters: Adapters = ADAPTERS): Record<string, MilestoneRules> {
  const milestones = names(draft.milestones)
  if (milestones.length === 0) return {}
  const config = parseConfig(raw, adapters)
  const key = draft.key.trim()
  const value = trackerValue(adapters, draft.tracker, draft.trackerProject, key)
  const placed = {
    keys: { ...config.keys, [id]: key },
    trackers: { ...config.trackers, [id]: draft.tracker },
    trackerProjects: { ...config.trackerProjects, ...(value === undefined ? {} : { [id]: value }) },
  }
  const place = readKeyOf(placed, id, adapters)
  const own: ChainRules = { ...DEFAULT_RULES, requiredMilestones: milestones }
  const without = (list: string[], gone: string[]) => list.filter((name) => !gone.some((each) => sameName(each, name)))
  const yielded: Record<string, MilestoneRules> = {}
  for (const project of Object.keys(config.projects)) {
    const rules = config.rules[project]!
    if (config.trackers[project] !== draft.tracker || readKeyOf(placed, project, adapters) !== place || splitsMilestones(rules, own)) continue
    const kept = without(rules.requiredMilestones, milestones)
    if (rules.requiredMilestones.length === 0) yielded[project] = { excludedMilestones: [...rules.excludedMilestones, ...without(milestones, rules.excludedMilestones)] }
    else if (kept.length > 0) yielded[project] = { requiredMilestones: kept }
  }
  return yielded
}

/** The raw config without the entry of the project with the id; the rest stays as written. */
export function withoutProject(raw: unknown, id: string): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const projects = Array.isArray(config.projects) ? (config.projects as unknown[]) : []
  const kept = projects.filter((entry) => !(isPlainObject(entry) && entry.id === id))
  if (kept.length === projects.length) throw fail('config.unknownProject', { key: id })
  return { ...config, projects: kept }
}

/** The project's entry and the raw config with it replaced by what `edit` makes of it. */
function withEntry(raw: unknown, id: string, edit: (entry: Record<string, unknown>) => Record<string, unknown>): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const projects = Array.isArray(config.projects) ? (config.projects as unknown[]) : []
  const index = projects.findIndex((entry) => isPlainObject(entry) && entry.id === id)
  if (index < 0) throw fail('config.unknownProject', { key: id })
  return { ...config, projects: projects.map((entry, at) => (at === index ? edit(entry as Record<string, unknown>) : entry)) }
}

/** The raw config with `repo` as the project's folder on the hub (BTN-2726). */
export const withRepo = (raw: unknown, id: string, repo: string): Record<string, unknown> => withEntry(raw, id, (entry) => ({ ...entry, repo }))

/** The raw config with the site among those the project's sessions open without a question: the card's "Allow for the project" (BTN-2209). */
export const withAllowedSite = (raw: unknown, id: string, site: string): Record<string, unknown> => withSite(raw, id, 'allowed', site, true)

/** The raw config with the site among the project's own, or without it: the card's "On this site" and its "Ask again" (BTN-2448). */
export const withOwnSite = (raw: unknown, id: string, site: string, on: boolean): Record<string, unknown> => withSite(raw, id, 'own', site, on)

function withSite(raw: unknown, id: string, list: 'own' | 'allowed', site: string, on: boolean): Record<string, unknown> {
  return withEntry(raw, id, (entry) => {
    const sites = isPlainObject(entry.browser) && Array.isArray(entry.browser[list]) ? (entry.browser[list] as unknown[]) : []
    if (sites.includes(site) === on) return entry
    const next = on ? [...sites, site] : sites.filter((each) => each !== site)
    const row = { key: `browser.${list}`, project: id, qualifier: '' }
    return writeRows(entry, [next.length === 0 ? { op: 'unset', ...row } : { op: 'set', ...row, value: next }])
  })
}

/** The raw config with the extra task feed appended to the project's entry (BTN-66); the feed is checked as the config parses. */
export function withFeed(raw: unknown, id: string, feed: Omit<FeedView, 'place'> & { place: string | null }, adapters: Adapters = ADAPTERS): Record<string, unknown> {
  return withEntry(raw, id, (entry) => {
    const own = adapters[feed.tracker]?.projectKey?.key
    const key = feed.key.trim()
    const value = trackerValue(adapters, feed.tracker, feed.place, key)
    const added = { id: feed.id, tracker: feed.tracker, key, ...(own === undefined || value === undefined ? {} : { [own]: value }) }
    return { ...entry, feeds: [...(Array.isArray(entry.feeds) ? entry.feeds : []), added] }
  })
}

/** The raw config without the project's feed of the id; a project left without feeds loses the key. */
export function withoutFeed(raw: unknown, id: string, feedId: string): Record<string, unknown> {
  return withEntry(raw, id, (entry) => {
    const feeds = Array.isArray(entry.feeds) ? (entry.feeds as unknown[]) : []
    const kept = feeds.filter((feed) => !(isPlainObject(feed) && feed.id === feedId))
    if (kept.length === feeds.length) throw fail('config.unknownFeed', {})
    const { feeds: _, ...rest } = entry
    return kept.length === 0 ? rest : { ...rest, feeds: kept }
  })
}

/** The raw config with the feed's own chain rule keys (BTN-553), cleaned as a profile's; none set drops the key. */
export function withFeedRules(raw: unknown, id: string, feedId: string, rules: Partial<ChainRules>): Record<string, unknown> {
  return withEntry(raw, id, (entry) => {
    const feeds = Array.isArray(entry.feeds) ? (entry.feeds as unknown[]) : []
    if (!feeds.some((feed) => isPlainObject(feed) && feed.id === feedId)) throw fail('config.unknownFeed', {})
    const chain = cleanRules(rules, RULE_KEYS)
    const ruled = (feed: Record<string, unknown>) => {
      const { chain: _, ...rest } = feed
      return Object.keys(chain).length === 0 ? rest : { ...rest, chain }
    }
    return { ...entry, feeds: feeds.map((feed) => (isPlainObject(feed) && feed.id === feedId ? ruled(feed) : feed)) }
  })
}

/**
 * The raw config with a task source's own status moves (BTN-554): the project's main tracker (`feedId` null, its
 * `statusMoves` row) or a feed (its `moves`); none set drops them.
 */
export function withSourceMoves(raw: unknown, id: string, feedId: string | null, moves: StatusMoves): Record<string, unknown> {
  const clean = statusMovesOf(moves, 'moves')
  const empty = Object.keys(clean).length === 0
  return withEntry(raw, id, (entry) => {
    if (feedId === null) {
      return writeRows(entry, [empty ? { op: 'unset', key: 'statusMoves', project: id, qualifier: '' } : { op: 'set', key: 'statusMoves', project: id, qualifier: '', value: clean }])
    }
    const feeds = Array.isArray(entry.feeds) ? (entry.feeds as unknown[]) : []
    if (!feeds.some((feed) => isPlainObject(feed) && feed.id === feedId)) throw fail('config.unknownFeed', {})
    const moved = (feed: Record<string, unknown>) => {
      const { moves: _, ...rest } = feed
      return empty ? rest : { ...rest, moves: clean }
    }
    return { ...entry, feeds: feeds.map((feed) => (isPlainObject(feed) && feed.id === feedId ? moved(feed) : feed)) }
  })
}

/** The raw config with the shared keys set from the form, by the same rule as `withProjectForm`, against the defaults. */
export function withSharedForm(raw: unknown, form: SharedForm, base: SharedForm): Record<string, unknown> {
  const changed = (field: keyof SharedForm) => !same(base[field], form[field])
  const rules = rulesOf(form.chain)
  const byProvider = ['accounts', 'execution', 'cli'] as const
  const trimmed = (names: Record<string, string>, provider: string) => names[provider]?.trim() ?? ''
  const values: FormValue[] = [
    value('parallel', 'parallel', form.parallel),
    value('brief', 'brief', form.brief),
    ...RULE_KEYS.map((rule) => value(`chain.${rule}`, `chain.${rule}`, rules[rule])),
    value('provider', 'provider', form.provider),
    value('profile', 'profile', form.profile),
    ...byProvider.flatMap((field) =>
      [...new Set([...Object.keys(form[field]), ...Object.keys(base[field])])].map((provider) =>
        value(`${field}.${provider}`, field, trimmed(form[field], provider) || undefined, provider),
      ),
    ),
    value('prompt', 'prompt', form.prompt?.trim() || undefined),
    value('language', 'language', form.language),
    { group: 'promptLanguage', key: 'promptLanguage', qualifier: '', value: form.promptLanguage, fallback: form.language ?? DEFAULT_LANGUAGE },
    value('hiddenSkills', 'hiddenSkills', names(form.hiddenSkills)),
    value('dictation', 'dictation.words', names(form.dictation.words)),
    value('dictation', 'dictation.fixes', form.dictation.fixes),
    value('dictation', 'dictation.fillers', form.dictation.fillers),
    value('browserRisky', 'browser.risky', names(form.browserRisky)),
    value('browserAskForeign', 'browser.askForeign', form.browserAskForeign),
    value('browserAskRisky', 'browser.askRisky', form.browserAskRisky),
    value('browserAskSend', 'browser.askSend', form.browserAskSend),
    value('browserAskFiles', 'browser.askFiles', form.browserAskFiles),
    value('browserVideo', 'browser.video', form.browserVideo),
    value('protection', 'protection', form.protection),
    value('cacheTtl', 'cacheTtl', form.cacheTtl),
    value('contextHandoffs', 'contextHandoffs', form.contextHandoffs),
    value('keepWarm', 'keepWarm', form.keepWarm),
    value('chatSessions', 'chatSessions', form.chatSessions),
    value('attachmentLimit', 'attachmentLimit', form.attachmentLimit),
    value('defaultGit', 'defaultGit', form.defaultGit),
    value('setupPassed', 'setupPassed', form.setupPassed),
    value('cliCheck', 'cliCheck', form.cliCheck),
    value('switchOnLimit', 'switchOnLimit', form.switchOnLimit),
    value('claudeResets', 'claudeResets', form.claudeResets),
    value('ci', 'ci.guard', form.ci.guard),
    value('ci', 'ci.kinds', CI_KINDS.filter((kind) => form.ci.kinds.includes(kind))),
    value('ci', 'ci.waitMinutes', form.ci.waitMinutes),
    value('ci', 'ci.recheckMain', form.ci.recheckMain),
    value('ci', 'ci.fixTask', form.ci.fixTask),
    value('ci', 'ci.rerunFailed', form.ci.rerunFailed),
    value('fillMilestone', 'fillMilestone', form.fillMilestone),
    value('landingHold', 'landingHold', form.landingHold),
    value('quietMinutes', 'quietMinutes', form.quietMinutes),
    value('wakeMinutes', 'wakeMinutes', form.wakeMinutes),
    value('allowedHosts', 'allowedHosts', names(form.allowedHosts).map((name) => pageHostOf(name) ?? name.toLowerCase())),
    value('machinesAddress', 'machinesAddress', form.machinesAddress?.trim().toLowerCase() || undefined),
    value('memoryMirror', 'memoryMirror', form.memoryMirror?.trim() || undefined),
    ...(['warn', 'danger'] as const).map((key) => value('context', `context.${key}`, form.context[key])),
    ...(['minTasks', 'minSessions', 'days'] as const).map((key) => value('stats', `stats.compare.${key}`, form.stats.compare[key])),
    value('stats', 'stats.moves', form.stats.moves),
    value('stats', 'stats.otherBelow', form.stats.otherBelow),
    value('stats', 'stats.checkpointTokens', form.stats.checkpointTokens),
    ...(['first', 'late', 'hard'] as const).map((key) => value('stats', `stats.checkpointShares.${key}`, form.stats.checkpointShares[key])),
    value('updates', 'updates.check', form.updates.check),
    value('updates', 'updates.notify', form.updates.notify),
    value('backup', 'backup.dir', form.backup.dir),
    value('backup', 'backup.keep', form.backup.keep),
  ]
  const changedGroup = (group: string) => {
    const [field, part] = group.split('.') as [keyof SharedForm, string | undefined]
    if (field === 'promptLanguage') return changed('language') || changed('promptLanguage')
    if (part === undefined) return changed(field)
    if (field === 'chain') return !same(base.chain[part as keyof ChainRules], rules[part as keyof ChainRules])
    return trimmed(form[field] as Record<string, string>, part) !== trimmed(base[field] as Record<string, string>, part)
  }
  return withRows(raw, changesOf(null, values, changedGroup))
}

/** The raw config with the given keys of `updates` set, against the defaults: what the toast's buttons write. */
export function withUpdates(raw: unknown, patch: Partial<Pick<UpdateSettings, 'check' | 'notify'>>): Record<string, unknown> {
  const values = Object.entries(patch).map(([key, setting]) => value('updates', `updates.${key}`, setting))
  return withRows(raw, changesOf(null, values, () => true))
}

/** Even Keel's switches the page writes at once, outside the forms: the chain's and the "Test projects" ones. */
export type Switches = Pick<EvenKeelConfig, 'unattended' | 'trimTools' | 'homeShowTests' | 'statsShowTests'>

/** The raw config with the switches set, against the defaults: "Unattended", "Trim the tools", "Test projects". */
export function withSwitches(raw: unknown, patch: Partial<Switches>): Record<string, unknown> {
  const values = Object.entries(patch).map(([key, setting]) => value(key, key, setting))
  return withRows(raw, changesOf(null, values, () => true))
}

/**
 * The raw config with one `notices` entry written (BTN-759): what "Don't show again" and the switches of the "Notices"
 * section write. Even Keel's `true` is the default and leaves no row; a project's `true` or `false` is its own over
 * Even Keel's, its `null` — back to Even Keel's.
 */
export function withNotice(raw: unknown, project: string | null, kind: NoticeKind, shown: boolean | null): Record<string, unknown> {
  const unset = shown === null || (project === null && shown)
  return withRows(raw, [unset ? { op: 'unset', key: 'notices', project, qualifier: kind } : { op: 'set', key: 'notices', project, qualifier: kind, value: shown }])
}

/** The raw config with the switches of one rules file changed at one level (BTN-2183, `rulePatched`): only what differs stays. */
export function withRuleFile(raw: unknown, project: string | null, rule: RuleRef, patch: RuleFilePatch): Record<string, unknown> {
  const projects = isPlainObject(raw) && Array.isArray(raw.projects) ? (raw.projects as unknown[]) : []
  const level = project === null ? raw : projects.find((entry) => isPlainObject(entry) && entry.id === project)
  const rows = isPlainObject(level) && isPlainObject(level.ruleFiles) ? level.ruleFiles : {}
  const value = rulePatched(ruleSwitchesOf(rows[ruleKey(rule)]) ?? undefined, patch, rule, project)
  const place = { key: 'ruleFiles', project, qualifier: ruleKey(rule) }
  return withRows(raw, [value === undefined ? { op: 'unset', ...place } : { op: 'set', ...place, value }])
}

/**
 * The raw config with the `notifications` key written whole (BTN-123): every change of the "Notifications" group goes
 * at once, no form. Settings equal to the defaults drop the row; settings the key refuses throw before anything is written.
 */
export function withNotifications(raw: unknown, settings: NotifySettings): Record<string, unknown> {
  const value = notifySettingsOf(settings)
  const unset = isDeepStrictEqual(value, notifySettingsOf(undefined))
  return withRows(raw, [unset ? { op: 'unset', key: 'notifications', project: null, qualifier: '' } : { op: 'set', key: 'notifications', project: null, qualifier: '', value }])
}

/** The raw config with the project's "Send" of notifications (BTN-123): on is the default and leaves no row. */
export function withNotifyProject(raw: unknown, project: string, on: boolean): Record<string, unknown> {
  return withRows(raw, [on ? { op: 'unset', key: 'notify', project, qualifier: '' } : { op: 'set', key: 'notify', project, qualifier: '', value: false }])
}

/** The raw config with the project's reports (BTN-2430) written whole; off and otherwise the defaults, they leave no row. */
export function withReports(raw: unknown, project: string, settings: ReportSettings): Record<string, unknown> {
  const value = reportSettingsOf(settings)
  const unset = !value.on && isDeepStrictEqual({ ...value, zone: null }, reportSettingsOf(undefined))
  return withRows(raw, [unset ? { op: 'unset', key: 'reports', project, qualifier: '' } : { op: 'set', key: 'reports', project, qualifier: '', value }])
}

/**
 * The raw config with the project's own milestone order (BTN-792): what dragging a milestone of the tracker window's
 * "Milestone order" writes, labels trimmed and each once; an empty one — "Back to automatic" — drops the row.
 */
export function withSavedMilestoneOrder(raw: unknown, project: string, labels: readonly string[]): Record<string, unknown> {
  const trimmed = labels.map((label) => label.trim()).filter((label) => label !== '')
  const clean = trimmed.filter((label, index) => trimmed.indexOf(label) === index)
  return withRows(raw, [clean.length === 0 ? { op: 'unset', key: 'milestoneOrder', project, qualifier: '' } : { op: 'set', key: 'milestoneOrder', project, qualifier: '', value: clean }])
}

/**
 * The raw config with a built-in milestone renamed or, `to` null, deleted in the project's own entry (BTN-1287): the
 * chain's milestone rules and the saved milestone order, each name once. Shared rules stay — they name no project's
 * milestone. Deleting the only milestone the chain is limited to is refused: the chain would take every milestone.
 */
export function withRenamedMilestone(raw: unknown, project: string, from: string, to: string | null): Record<string, unknown> {
  return withEntry(raw, project, (entry) => {
    const changes: RowChange[] = []
    for (const key of ['chain.requiredMilestones', 'chain.excludedMilestones', 'milestoneOrder']) {
      const list = rowValue(entry, key)
      if (!Array.isArray(list) || !list.some((name) => typeof name === 'string' && sameName(name, from))) continue
      const renamed = list.flatMap((name) => (typeof name === 'string' && sameName(name, from) ? (to === null ? [] : [to]) : [name]))
      const clean = renamed.filter((name, index) => renamed.findIndex((each) => typeof each === 'string' && typeof name === 'string' && sameName(each, name)) === index)
      if (key === 'chain.requiredMilestones' && clean.length === 0) throw fail('builtin.milestoneRequired', { milestone: from })
      changes.push(clean.length === 0 ? { op: 'unset', key, project, qualifier: '' } : { op: 'set', key, project, qualifier: '', value: clean })
    }
    return writeRows(entry, changes)
  })
}

/**
 * The raw config with a built-in label renamed, merged or, `to` null, deleted in the project's chain rules (BTN-2279), each
 * name once. A list the project takes from the shared rules becomes its own only where the new name would fall out of
 * it: a task excluded by "Manual" stays out of the chain whatever the label is called. `intakeLabel` stays: it names a
 * label of GitHub. Deleting the only required label is refused: the chain would take every task.
 */
export function withRenamedLabel(raw: unknown, project: string, from: string, to: string | null): Record<string, unknown> {
  const shared = isPlainObject(raw) ? raw : {}
  return withEntry(raw, project, (entry) => {
    const changes: RowChange[] = []
    for (const key of ['chain.requiredLabels', 'chain.excludedLabels']) {
      const own = rowValue(entry, key)
      const list = Array.isArray(own) ? own : rowValue(shared, key)
      if (!Array.isArray(list)) continue
      const names = list.filter((name): name is string => typeof name === 'string')
      if (!names.some((name) => sameName(name, from))) continue
      if (!Array.isArray(own) && (to === null || names.some((name) => name !== from && sameName(name, to)))) continue
      const renamed = names.flatMap((name) => (sameName(name, from) ? (to === null ? [] : [to]) : [name]))
      const clean = renamed.filter((name, index) => renamed.findIndex((each) => sameName(each, name)) === index)
      if (key === 'chain.requiredLabels' && clean.length === 0) throw fail('builtin.labelRequired', { label: from })
      // An empty list is written, not dropped: the shared one must not come back in its place.
      changes.push({ op: 'set', key, project, qualifier: '', value: clean })
    }
    return writeRows(entry, changes)
  })
}

function rowValue(entry: Record<string, unknown>, key: string): unknown {
  let value: unknown = entry
  for (const part of key.split('.')) value = isPlainObject(value) ? value[part] : undefined
  return value
}

/**
 * The raw config with the project's README badge (BTN-917): what the badge dialog writes, read back as the config reads
 * it, so a bad address or name is refused here; `null` drops the row — no badge.
 */
export function withBadge(raw: unknown, project: string, badge: BadgeSettings | null): Record<string, unknown> {
  const clean = badge === null ? null : badgeSettingsOf(badge, 'badge')
  return withRows(raw, [clean === null ? { op: 'unset', key: 'badge', project, qualifier: '' } : { op: 'set', key: 'badge', project, qualifier: '', value: clean }])
}

/**
 * The raw config with the project's own Leaks norms (BTN-2029): what the page's "Norms" modal writes. A norm left out
 * stays as it is, `null` drops the project's row — back to Even Keel's.
 */
export function withLeakNorms(raw: unknown, project: string, values: Partial<Record<LeakNormKey, number | null>>): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const entry = Array.isArray(config.projects) ? config.projects.find((each: unknown) => isPlainObject(each) && each.id === project) : undefined
  if (!isPlainObject(entry)) throw fail('config.unknownProject', { key: project })
  const rows = LEAK_NORM_KEYS.flatMap((norm) => {
    const given = values[norm]
    if (given === undefined) return []
    const key = `stats.leaks.${norm}`
    if (given !== null && !isLeakNorm(norm, given)) throw fail('config.leakNorm', { where: `${String(entry.key)}.${key}`, value: JSON.stringify(given), ...LEAK_NORM_LIMITS[norm] })
    return [given === null ? { op: 'unset' as const, key, project, qualifier: '' } : { op: 'set' as const, key, project, qualifier: '', value: given }]
  })
  return withRows(raw, rows)
}

/** The raw config with Tally's place set: what the page's stats setup and settings write. */
export function withTally(raw: unknown, mode: TallyMode): Record<string, unknown> {
  return withRows(raw, changesOf(null, [value('tally', 'tally', mode)], () => true))
}

/**
 * The raw config with the shared provider moved to `provider` and its shared account set: what moving the Even Keel
 * role writes. A shared profile the account surely does not run (`neverRuns`) gives way to the first one of `provider`
 * (BTN-2104). Projects with their own provider or account keep them.
 */
export function withRunAccount(raw: unknown, provider: string, key: string, refusals: ModelRefusals): Record<string, unknown> {
  const config = isPlainObject(raw) ? raw : {}
  const profiles = profilesOf(config.profiles ?? [])
  const chosen = profileOf(profiles, config.profile as string | null | undefined)
  const values = [value('provider', 'provider', provider), value('accounts', 'accounts', key.trim() || undefined, provider)]
  if (chosen !== undefined && neverRuns(chosen, { provider, key: key.trim() }, refusals)) {
    const next = withDefaultProfile(profiles, provider)
    values.push(value('profiles', 'profiles', next), value('profile', 'profile', next.find((each) => each.provider === provider)!.id))
  }
  return withRows(raw, changesOf(null, values, () => true))
}

/**
 * The raw config with only the shared pool's entry of `provider` set: the first account added while it names no folder.
 * An agent no profile is of gets one on its defaults, so that there is something to choose.
 */
export function withSharedAccount(raw: unknown, provider: string, key: string): Record<string, unknown> {
  const profiles = profilesOf((isPlainObject(raw) ? raw.profiles : undefined) ?? [])
  const values = [value('accounts', 'accounts', key.trim() || undefined, provider), value('profiles', 'profiles', withDefaultProfile(profiles, provider))]
  return withRows(raw, changesOf(null, values, () => true))
}

/**
 * The raw config with every pool entry of `provider` naming `from`, the shared one's and each project's, naming `to`:
 * what hands a signed-out shared folder over to the account's own (BTN-2587). Null when none names it.
 */
export function withReplacedAccount(raw: unknown, provider: string, from: string, to: string): Record<string, unknown> | null {
  const config = parseConfig(raw, ADAPTERS)
  const scopes = [null, ...Object.keys(config.projects)].filter((project) => (project === null ? config : config.settings[project])?.accounts?.[provider] === from)
  if (scopes.length === 0) return null
  return scopes.reduce((next, project) => withRows(next, changesOf(project, [value('accounts', 'accounts', to, provider)], () => true)), raw as Record<string, unknown>)
}

/** The raw config with only the provider's `execution` set: what the start writes from the accounts' old transports. */
export function withExecution(raw: unknown, provider: string, mode: string): Record<string, unknown> {
  return withRows(raw, changesOf(null, [value('execution', 'execution', mode, provider)], () => true))
}

/** Names trimmed, blanks dropped; an empty `active` or `terminal` goes by the categories of the statuses. */
function rulesOf(rules: ChainRules): ChainRules {
  const statuses = (list: string[] | null) => (list === null || names(list).length === 0 ? null : names(list))
  return {
    active: statuses(rules.active),
    terminal: statuses(rules.terminal),
    requiredLabels: names(rules.requiredLabels),
    excludedLabels: names(rules.excludedLabels),
    // A page open since before the milestone rules sends none.
    requiredMilestones: names(rules.requiredMilestones ?? []),
    excludedMilestones: names(rules.excludedMilestones ?? []),
  }
}
