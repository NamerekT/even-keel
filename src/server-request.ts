import { isNoticeKind, type NoticeKind } from './notice/kinds.js'
import { fail, type NoticeCode } from './notice/notice.js'
import { DEFAULT_RISKY } from './browser/risky.js'
import { DEFAULT_CHANGELOG } from './changelog/file.js'
import { ATTACHMENT_LIMIT_MB } from './builtin/model.js'
import { DEFAULT_BACKUP } from './storage/backup-model.js'
import { DEFAULT_CACHE_TTL, DEFAULT_CHAT_SESSIONS, DEFAULT_CI, DEFAULT_KEEP_WARM } from './settings/defaults.js'
import { EDIT_CHOICES, type EditChoice } from './account/settingsLayer.js'
import { OWN_KEYS } from './settings/registry.js'
import type { AnswerRequest } from './server.js'
import type { Language } from './language.js'
import type { CacheTtl, CheckpointShares, CiSettings, ContextScale, DraftMachine, FeedDraft, OwnValues, ProjectDraft, ProjectForm, SharedForm, Standard, StatsConfig } from './state.js'
import { DEFAULT_QUIET } from './chain/quiet.js'
import { DEFAULT_DICTATION_TEXT } from './dictation/clean.js'
import type { ChainRules } from './chain/rules.js'
import { CI_KINDS, type CiKind } from './ci/model.js'
import { DEFAULT_SHARES } from './stats/checkpoint.js'
import type { CompareSettings } from './stats/rules.js'
import { LEAK_NORM_KEYS, type LeakNormKey } from './stats/leaks.js'
import type { TallyServerDraft } from './stats/connect.js'
import { isTallyMode, type TallyMode } from './stats/mode.js'
import { PROFILE_RULE_KEYS } from './profiles/model.js'
import { projectColorOf } from './projects/colors.js'
import { DEFAULT_RULE_SWITCHES, ruleOfKey, ruleSwitchesOf, type RuleFilePatch, type RuleRef } from './projects/ruleFiles.js'
import type { Protection } from './sessions/protection.js'
import { PASSABLE_STEPS, type PassableStep } from './setup.js'
import { BROWSER_ID, hotkeyBindingsOf, type HotkeyBindings } from './hotkeys.js'
import type { JoinRequest } from './jobs/model.js'
import type { RecordingDetails } from './dictation/transcribe.js'
import { FOLDER_NAME_LENGTH, type ProjectFolder } from './projects/folders.js'
import { DEFAULT_PRIORITY } from './projects/order.js'

export function browserOf(body: Record<string, unknown>): string {
  if (typeof body.browser !== 'string' || !BROWSER_ID.test(body.browser)) throw fail('request.required', { field: 'browser' })
  return body.browser
}

export function hotkeysOf(body: Record<string, unknown>): HotkeyBindings {
  const bindings = hotkeyBindingsOf(body.bindings)
  if (bindings === null) throw fail('request.required', { field: 'bindings' })
  return bindings
}

export function projectOf(body: Record<string, unknown>): string {
  if (typeof body.project !== 'string' || body.project === '') throw fail('request.required', { field: 'project' })
  return body.project
}

/** What a chain command was aimed at, for the service log: `project/task`, the order, or the switch. */
export function commandTarget(body: Record<string, unknown>): string {
  const parts = [body.project, body.task].filter((part) => typeof part === 'string' && part !== '')
  if (Array.isArray(body.order)) parts.push(body.order.join(','))
  if (typeof body.on === 'boolean') parts.push(body.on ? 'on' : 'off')
  return parts.join('/')
}

export function flagOf(body: Record<string, unknown>): boolean {
  if (typeof body.on !== 'boolean') throw fail('request.required', { field: 'on' })
  return body.on
}

export function taskOf(body: Record<string, unknown>): string {
  if (typeof body.task !== 'string' || body.task === '') throw fail('request.required', { field: 'task' })
  return body.task
}

export function answerOf(body: Record<string, unknown>): AnswerRequest {
  const { sessionId, ask, answers, text, files } = body
  if (typeof sessionId !== 'string' || sessionId === '') throw fail('request.required', { field: 'sessionId' })
  if (ask !== null && (typeof ask !== 'string' || ask === '')) throw fail('request.required', { field: 'ask' })
  const answered = typeof answers === 'object' && answers !== null && !Array.isArray(answers) ? Object.entries(answers) : []
  const sent = Array.isArray(files) ? files : []
  if (!answered.every(([, value]) => typeof value === 'string')) throw fail('request.required', { field: 'answers' })
  if (!sent.every((file) => typeof file?.name === 'string' && typeof file?.data === 'string')) throw fail('request.required', { field: 'files' })
  return {
    project: projectOf(body),
    task: taskOf(body),
    sessionId,
    ask,
    answers: Object.fromEntries(answered) as Record<string, string>,
    text: typeof text === 'string' ? text : '',
    files: sent.map((file: { name: string; data: string }) => ({ name: file.name, data: Buffer.from(file.data, 'base64') })),
    renew: body.renew === true,
  }
}

/** The values a settings form started from: only a field that differs from them is written over the file. */
export function baseOf(body: Record<string, unknown>): Record<string, unknown> {
  return mapOf(body.base, 'base', () => true)
}

// The shape only: the values are judged by `parseConfig` when the form is written into the config.
export function draftOf(body: Record<string, unknown>): ProjectDraft {
  const { slot } = body
  if (!Number.isInteger(slot) || (slot as number) < 0) throw fail('request.required', { field: 'slot' })
  const text = (field: keyof ProjectDraft) => textOf(body[field], field)
  const profile = body.profile === undefined || body.profile === null ? null : text('profile')
  // A page open since before the milestones field sends none.
  const milestones = body.milestones ?? []
  if (!Array.isArray(milestones) || milestones.some((name) => typeof name !== 'string')) throw fail('request.required', { field: 'milestones' })
  const fields = { repo: text('repo'), branch: text('branch'), key: text('key'), name: text('name'), tracker: text('tracker'), trackerProject: text('trackerProject') }
  // A page open since before the agent field sends none: the shared provider.
  const provider = body.provider === undefined || body.provider === null ? null : text('provider')
  if (body.git !== undefined && typeof body.git !== 'boolean') throw fail('request.required', { field: 'git' })
  // A page open since before the source (BTN-1048) sends none: a checkout already there.
  const { source } = body
  if (source !== undefined && source !== 'clone' && source !== 'new' && source !== 'existing') throw fail('request.required', { field: 'source' })
  // The one field of BTN-1093 is read by the service; a page from before it sends the source instead.
  const optional = (field: 'remote' | 'folder' | 'target' | 'main' | 'mainRoot' | 'address') => (body[field] === undefined ? {} : { [field]: textOf(body[field], field) })
  if (body.here !== undefined && typeof body.here !== 'boolean') throw fail('request.required', { field: 'here' })
  if (body.send !== undefined && typeof body.send !== 'boolean') throw fail('request.required', { field: 'send' })
  return {
    ...fields,
    profile,
    slot: slot as number,
    milestones: milestones as string[],
    provider,
    ...(body.git === false ? { git: false } : {}),
    ...(source === undefined ? {} : { source }),
    ...optional('remote'),
    ...optional('folder'),
    ...optional('target'),
    ...draftMachinesOf(body.machines),
    // A main machine elsewhere leaves the hub off unless it is ticked (BTN-2091): `true` is kept, as `false` is.
    ...(typeof body.here === 'boolean' ? { here: body.here } : {}),
    ...optional('main'),
    ...optional('mainRoot'),
    ...(body.send === true ? { send: true } : {}),
    ...optional('address'),
  }
}

/** The folder of a project not made yet on its main machine, as `machines/source` and `machines/address` take it. */
export function draftFolderOf(body: Record<string, unknown>): { from: string; folder: string; branch: string } {
  return { from: textOf(body.from, 'from'), folder: textOf(body.folder, 'folder'), branch: textOf(body.branch, 'branch') }
}

/** The wizard's machines elsewhere (BTN-1297): each an id and, if named, its folder there. */
function draftMachinesOf(value: unknown): { machines?: DraftMachine[] } {
  if (value === undefined) return {}
  if (!Array.isArray(value)) throw fail('request.required', { field: 'machines' })
  return {
    machines: value.map((each: unknown) => {
      const item = (each ?? {}) as Record<string, unknown>
      return { machine: textOf(item.machine, 'machine'), ...(item.folder === undefined ? {} : { folder: textOf(item.folder, 'folder') }) }
    }),
  }
}

export function feedDraftOf(body: Record<string, unknown>): FeedDraft {
  const optional = (field: 'place' | 'profile') => (body[field] === undefined || body[field] === null ? null : textOf(body[field], field))
  return { tracker: textOf(body.tracker, 'tracker'), key: textOf(body.key, 'key'), place: optional('place'), profile: optional('profile') }
}

export function projectFormOf(body: Record<string, unknown>): ProjectForm {
  const { name, prompt, beforeStart, check, afterGreen, ci, remoteProfiles, pullRequests, intakeLabel, mergeInto, carryAgent, fillMilestone, changelog, standards, provider, profile, accounts, branch, repo, tracker, trackerProject, slot, color, brief, chain } = body
  if (name !== undefined && name !== null && typeof name !== 'string') throw fail('request.required', { field: 'name' })
  if (prompt !== null && typeof prompt !== 'string') throw fail('request.required', { field: 'prompt' })
  const settings = {
    prompt,
    beforeStart: linesOf(beforeStart, 'beforeStart'),
    check: linesOf(check, 'check'),
    afterGreen: linesOf(afterGreen, 'afterGreen'),
    ci: ciOf(ci),
    remoteProfiles: mapOf<string>(remoteProfiles ?? {}, 'remoteProfiles', (value) => typeof value === 'string'),
  }
  if (typeof pullRequests !== 'boolean') throw fail('request.required', { field: 'pullRequests' })
  if (body.testProject !== undefined && typeof body.testProject !== 'boolean') throw fail('request.required', { field: 'testProject' })
  if (typeof fillMilestone !== 'boolean') throw fail('request.required', { field: 'fillMilestone' })
  // A page open since before release projects sends none.
  if (mergeInto !== undefined && mergeInto !== null && typeof mergeInto !== 'string') throw fail('request.required', { field: 'mergeInto' })
  // And one open since before the carry by itself (BTN-370).
  if (carryAgent !== undefined && typeof carryAgent !== 'boolean') throw fail('request.required', { field: 'carryAgent' })
  // So does one open since before the intake (BTN-262).
  if (intakeLabel !== undefined && intakeLabel !== null && typeof intakeLabel !== 'string') throw fail('request.required', { field: 'intakeLabel' })
  if (typeof changelog !== 'string') throw fail('request.required', { field: 'changelog' })
  // A page open since before the standards (BTN-359) sends none; the setting's own check judges the entries.
  if (standards !== undefined && !Array.isArray(standards)) throw fail('request.required', { field: 'standards' })
  if (provider !== null && typeof provider !== 'string') throw fail('request.required', { field: 'provider' })
  if (profile !== undefined && profile !== null && typeof profile !== 'string') throw fail('request.required', { field: 'profile' })
  if (trackerProject !== null && typeof trackerProject !== 'string') throw fail('request.required', { field: 'trackerProject' })
  if (!Number.isInteger(slot) || (slot as number) < 0) throw fail('request.required', { field: 'slot' })
  // A number out of the palette is left to the setting's own check, which names the range.
  if (color !== null && !Number.isInteger(color) && projectColorOf(color) === undefined) throw fail('request.required', { field: 'color' })
  // A page open since before the priority field (BTN-2665) sends none.
  const priority = body.priority ?? DEFAULT_PRIORITY
  if (!Number.isSafeInteger(priority) || (priority as number) < 0) throw fail('request.required', { field: 'priority' })
  // A page open since before the width field (BTN-1271) sends none.
  const width = body.width ?? 1
  if (!Number.isInteger(width) || (width as number) < 1) throw fail('request.required', { field: 'width' })
  // And one open since before "Lanes by component" (BTN-1273).
  if (body.sessionLabels !== undefined && typeof body.sessionLabels !== 'boolean') throw fail('request.required', { field: 'sessionLabels' })
  if (body.sessionComponents !== undefined && typeof body.sessionComponents !== 'boolean') throw fail('request.required', { field: 'sessionComponents' })
  if (body.componentRequired !== undefined && typeof body.componentRequired !== 'boolean') throw fail('request.required', { field: 'componentRequired' })
  if (body.componentLanes !== undefined && typeof body.componentLanes !== 'boolean') throw fail('request.required', { field: 'componentLanes' })
  // And one open since before "Continue a broken-off turn" (BTN-1970).
  if (body.continueCutOff !== undefined && typeof body.continueCutOff !== 'boolean') throw fail('request.required', { field: 'continueCutOff' })
  // And before "Wait for new tasks" (BTN-2666).
  if (body.waitForTasks !== undefined && typeof body.waitForTasks !== 'boolean') throw fail('request.required', { field: 'waitForTasks' })
  return {
    ...settings,
    name: name ?? null,
    pullRequests,
    testProject: body.testProject === true,
    intakeLabel: intakeLabel?.trim() || null,
    mergeInto: mergeInto?.trim() || null,
    carryAgent: carryAgent ?? false,
    // Read only: the form shows the mode and never writes it.
    git: body.git !== false,
    fillMilestone,
    // What the project ends up with, never written: a page from before the switch (BTN-1582) sends none.
    landingHold: body.landingHold !== false,
    // The same for the waits of unattended mode (BTN-2462).
    quietMinutes: body.quietMinutes === undefined ? DEFAULT_QUIET.quiet : numberOf(body.quietMinutes, 'quietMinutes'),
    wakeMinutes: body.wakeMinutes === undefined ? DEFAULT_QUIET.wake : numberOf(body.wakeMinutes, 'wakeMinutes'),
    changelog: changelog.trim() === '' ? DEFAULT_CHANGELOG : changelog,
    standards: (standards ?? []) as Standard[],
    provider,
    profile: profile?.trim() || null,
    accounts: mapOf(accounts, 'accounts', (value) => typeof value === 'string'),
    branch: textOf(branch, 'branch'),
    repo: textOf(repo, 'repo'),
    tracker: textOf(tracker, 'tracker'),
    trackerProject,
    slot: slot as number,
    priority: priority as number,
    width: width as number,
    componentLanes: body.componentLanes === true,
    componentRequired: body.componentRequired === true,
    // On by default: a page from before the switch sends none.
    sessionLabels: body.sessionLabels !== false,
    sessionComponents: body.sessionComponents !== false,
    continueCutOff: body.continueCutOff === true,
    waitForTasks: body.waitForTasks === true,
    color: color as number | string | null,
    brief: briefOf(brief),
    chain: rulesOf(chain),
    // The page's reading of `chain`, never written: the writer compares each key with what the project inherits.
    ownRules: [],
    // What the project ends up with: shown by the panel, never written; `own` is what is.
    promptLanguage: body.promptLanguage as Language,
    cacheTtl: (body.cacheTtl ?? null) as CacheTtl | null,
    contextHandoffs: (body.contextHandoffs ?? true) as boolean,
    checkpointTokens: (body.checkpointTokens ?? null) as number | null,
    checkpointShares: sharesOf(body.checkpointShares),
    browser: browserSitesOf(body.browser),
    own: ownOf(body.own),
  }
}

/** A page from before the browser's gate (BTN-2209) sends none: form and base then agree and nothing is written. */
function browserSitesOf(raw: unknown): NonNullable<ProjectForm['browser']> {
  const { own, allowed } = mapOf<unknown>(raw ?? {}, 'browser', () => true)
  return { own: linesOf(own ?? [], 'browser'), allowed: linesOf(allowed ?? [], 'browser') }
}

/** A page from before the own values sends none: form and base then agree and nothing is written. */
export function ownOf(raw: unknown): OwnValues {
  const own = mapOf<unknown>(raw ?? {}, 'own', () => true)
  if (Object.keys(own).some((key) => !(OWN_KEYS as readonly string[]).includes(key))) throw fail('request.required', { field: 'own' })
  return own as OwnValues
}

export function sharedFormOf(body: Record<string, unknown>): SharedForm {
  const { parallel, brief, chain, provider, profile, accounts, execution, cli, prompt, language, promptLanguage, hiddenSkills, cacheTtl, contextHandoffs, keepWarm, chatSessions, attachmentLimit, defaultGit, setupPassed, cliCheck, switchOnLimit, claudeResets, ci, fillMilestone, landingHold, allowedHosts, machinesAddress, memoryMirror, context, stats, updates } = body
  if (language !== null && typeof language !== 'string') throw fail('request.required', { field: 'language' })
  if (prompt != null && typeof prompt !== 'string') throw fail('request.required', { field: 'prompt' })
  if (profile != null && typeof profile !== 'string') throw fail('request.required', { field: 'profile' })
  if (cacheTtl != null && typeof cacheTtl !== 'string') throw fail('request.required', { field: 'cacheTtl' })
  if (machinesAddress != null && typeof machinesAddress !== 'string') throw fail('request.required', { field: 'machinesAddress' })
  if (memoryMirror != null && typeof memoryMirror !== 'string') throw fail('request.required', { field: 'memoryMirror' })
  return {
    protection: body.protection as Protection | undefined,
    parallel: numberOf(parallel, 'parallel'),
    brief: briefOf(brief),
    chain: rulesOf(chain),
    provider: textOf(provider, 'provider'),
    profile: profile?.trim() || null,
    accounts: mapOf(accounts, 'accounts', (value) => typeof value === 'string'),
    execution: mapOf(execution, 'execution', (value) => typeof value === 'string'),
    cli: mapOf(cli, 'cli', (value) => typeof value === 'string'),
    // A page from before the shared prompt sends none: form and base then agree and nothing is written.
    prompt: (prompt ?? null) as string | null,
    language: language as Language | null,
    promptLanguage: textOf(promptLanguage, 'promptLanguage') as Language,
    hiddenSkills: linesOf(hiddenSkills, 'hiddenSkills'),
    // A page from before the browser's gate (BTN-2209) sends none: the default, so nothing is written.
    browserRisky: linesOf(body.browserRisky ?? DEFAULT_RISKY, 'browserRisky'),
    // A page from before the switch sends none: off, as the default, so nothing is written.
    browserAskForeign: body.browserAskForeign === undefined ? false : switchOf(body.browserAskForeign, 'browserAskForeign'),
    browserVideo: body.browserVideo === undefined ? false : switchOf(body.browserVideo, 'browserVideo'),
    // The same for these three: on, as the default.
    browserAskRisky: body.browserAskRisky === undefined ? true : switchOf(body.browserAskRisky, 'browserAskRisky'),
    browserAskSend: body.browserAskSend === undefined ? true : switchOf(body.browserAskSend, 'browserAskSend'),
    browserAskFiles: body.browserAskFiles === undefined ? true : switchOf(body.browserAskFiles, 'browserAskFiles'),
    // A page from before the switch sends none: form and base then agree and nothing is written. `null` — the CLI decides.
    cacheTtl: (cacheTtl === undefined ? DEFAULT_CACHE_TTL : cacheTtl) as CacheTtl | null,
    // A page from before the switch sends none: on, as the default, so nothing is written.
    contextHandoffs: contextHandoffs === undefined ? true : switchOf(contextHandoffs, 'contextHandoffs'),
    // A page from before the setting sends none: the default, so nothing is written.
    keepWarm: keepWarm === undefined ? DEFAULT_KEEP_WARM : numberOf(keepWarm, 'keepWarm'),
    chatSessions: chatSessions === undefined ? DEFAULT_CHAT_SESSIONS : numberOf(chatSessions, 'chatSessions'),
    attachmentLimit: attachmentLimit === undefined ? ATTACHMENT_LIMIT_MB : numberOf(attachmentLimit, 'attachmentLimit'),
    // A page from before the setting sends none: not asked, as the default, so nothing is written.
    defaultGit: defaultGit == null ? null : switchOf(defaultGit, 'defaultGit'),
    // A page from before the setting sends none: nothing gone past, as the default, so nothing is written.
    setupPassed: setupPassed === undefined ? [] : passedOf(setupPassed),
    cliCheck: cliCheck === undefined ? false : switchOf(cliCheck, 'cliCheck'),
    // A page from before the switch sends none: off, as the default, so nothing is written.
    switchOnLimit: switchOnLimit === undefined ? false : switchOf(switchOnLimit, 'switchOnLimit'),
    claudeResets: claudeResets === undefined ? false : switchOf(claudeResets, 'claudeResets'),
    ci: ci === undefined ? DEFAULT_CI : ciOf(ci),
    fillMilestone: fillMilestone === undefined ? false : switchOf(fillMilestone, 'fillMilestone'),
    // A page from before the switch (BTN-1582) sends none: on, as the default, so nothing is written.
    landingHold: landingHold === undefined ? true : switchOf(landingHold, 'landingHold'),
    // A page from before the waits (BTN-2462) sends none: the defaults, so nothing is written.
    quietMinutes: body.quietMinutes === undefined ? DEFAULT_QUIET.quiet : numberOf(body.quietMinutes, 'quietMinutes'),
    wakeMinutes: body.wakeMinutes === undefined ? DEFAULT_QUIET.wake : numberOf(body.wakeMinutes, 'wakeMinutes'),
    allowedHosts: linesOf(allowedHosts, 'allowedHosts'),
    // A page from before the setting sends none: not set, as the default, so nothing is written.
    machinesAddress: (machinesAddress ?? null) as string | null,
    memoryMirror: (memoryMirror ?? null) as string | null,
    // A page from before the setting (BTN-2565) sends none: the default, so nothing is written.
    dictation: body.dictation === undefined ? DEFAULT_DICTATION_TEXT : dictationOf(body.dictation),
    context: mapOf(context, 'context', (value) => typeof value === 'number') as unknown as ContextScale,
    stats: statsOf(stats),
    updates: updatesOf(updates),
    backup: backupOf(body.backup),
  }
}

/** A page from before the backup's settings sends none: the defaults, so nothing is written. */
function backupOf(raw: unknown): SharedForm['backup'] {
  if (raw === undefined) return { ...DEFAULT_BACKUP }
  const { dir, keep } = mapOf(raw, 'backup', () => true)
  if (dir != null && typeof dir !== 'string') throw fail('request.required', { field: 'backup' })
  return { dir: typeof dir === 'string' && dir.trim() !== '' ? dir.trim() : null, keep: numberOf(keep, 'backup') }
}

/** The shape only: what a word or a replacement may be is the setting's to say. */
function dictationOf(raw: unknown): SharedForm['dictation'] {
  const { words, fixes, fillers } = mapOf(raw, 'dictation', () => true)
  if (!Array.isArray(fixes)) throw fail('request.required', { field: 'dictation' })
  return { words: linesOf(words, 'dictation'), fixes: fixes as SharedForm['dictation']['fixes'], fillers: switchOf(fillers, 'dictation') }
}

/** A page from before the update switches sends none: form and base then agree and nothing is written. */
export function updatesOf(raw: unknown): SharedForm['updates'] {
  if (raw === undefined) return { check: true, notify: true }
  const { check, notify } = mapOf(raw, 'updates', (value) => typeof value === 'boolean')
  return { check: switchOf(check, 'updates'), notify: switchOf(notify, 'updates') }
}

/** The Leaks norms are left out: no form writes them, `leaks/norms` does. */
export function statsOf(raw: unknown): SharedForm['stats'] {
  const { compare, moves, otherBelow, checkpointTokens, checkpointShares } = mapOf(raw, 'stats', () => true)
  if (checkpointTokens !== null && typeof checkpointTokens !== 'number') throw fail('request.required', { field: 'stats' })
  return {
    compare: mapOf(compare, 'stats', (value) => typeof value === 'number') as unknown as CompareSettings,
    moves: mapOf(moves, 'stats', (value) => typeof value === 'string'),
    otherBelow: numberOf(otherBelow, 'stats'),
    checkpointTokens,
    checkpointShares: sharesOf(checkpointShares),
  }
}

/** The "Norms" modal's values (BTN-2029): a known norm's number, or `null` — back to Even Keel's; checked again by the config. */
export function leakNormValuesOf(raw: unknown): Partial<Record<LeakNormKey, number | null>> {
  const values = mapOf<number | null>(raw, 'values', (value) => value === null || typeof value === 'number')
  if (Object.keys(values).some((key) => !(LEAK_NORM_KEYS as readonly string[]).includes(key))) throw fail('request.required', { field: 'values' })
  return values
}

/** A page from before the shares sends none: form and base then agree and nothing is written. */
export function sharesOf(raw: unknown): CheckpointShares {
  if (raw === undefined) return DEFAULT_SHARES
  const { first, late, hard } = mapOf(raw, 'stats', (value) => typeof value === 'number')
  return { first: numberOf(first, 'stats'), late: numberOf(late, 'stats'), hard: numberOf(hard, 'stats') }
}

export function rulesOf(raw: unknown): ChainRules {
  const { active, terminal, requiredLabels, excludedLabels, requiredMilestones, excludedMilestones } = mapOf(raw, 'chain', () => true)
  const statuses = (list: unknown) => (list === null ? null : linesOf(list, 'chain'))
  return {
    active: statuses(active),
    terminal: statuses(terminal),
    requiredLabels: linesOf(requiredLabels, 'chain'),
    excludedLabels: linesOf(excludedLabels, 'chain'),
    requiredMilestones: linesOf(requiredMilestones ?? [], 'chain'),
    excludedMilestones: linesOf(excludedMilestones ?? [], 'chain'),
  }
}

/**
 * A profile's rules — or with every rule key, a feed's own (BTN-553): only the keys sent, a status list may be `null`
 * (by the status category).
 */
export function profileRulesOf(raw: unknown, keys: readonly (keyof ChainRules)[] = PROFILE_RULE_KEYS): Partial<ChainRules> {
  const sent = mapOf(raw, 'rules', () => true)
  const rules: Partial<ChainRules> = {}
  for (const key of keys) {
    const value = sent[key]
    if (value === undefined) continue
    Object.assign(rules, { [key]: value === null && (key === 'active' || key === 'terminal') ? null : linesOf(value, 'rules') })
  }
  return rules
}

function passedOf(raw: unknown): PassableStep[] {
  const steps = linesOf(raw, 'setupPassed')
  if (steps.some((step) => !(PASSABLE_STEPS as readonly string[]).includes(step))) throw fail('request.required', { field: 'setupPassed' })
  return steps as PassableStep[]
}

export function linesOf(raw: unknown, field: string): string[] {
  if (!Array.isArray(raw) || !raw.every((line) => typeof line === 'string')) throw fail('request.required', { field })
  return raw
}

export function labelList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((label) => typeof label !== 'string' || label.trim() === '')) throw fail('request.required', { field })
  return value as string[]
}

export function textOf(raw: unknown, field: string): string {
  if (typeof raw !== 'string') throw fail('request.required', { field })
  return raw
}

/** `textOf` for a field that may be left out: absent or `null` — `null`. */
export function optionalText(raw: unknown, field: string): string | null {
  return raw === null || raw === undefined ? null : textOf(raw, field)
}

export function numberOf(raw: unknown, field: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw fail('request.required', { field })
  return raw
}

export function switchOf(raw: unknown, field: string): boolean {
  if (typeof raw !== 'boolean') throw fail('request.required', { field })
  return raw
}

export function briefOf(raw: unknown): boolean | null {
  return raw === null ? null : switchOf(raw, 'brief')
}

export function mapOf<T>(raw: unknown, field: string, fits: (value: unknown) => boolean): Record<string, T> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !Object.values(raw).every(fits)) throw fail('request.required', { field })
  return raw as Record<string, T>
}

export function ciOf(raw: unknown): CiSettings {
  const { guard, kinds, waitMinutes, recheckMain, fixTask, rerunFailed = DEFAULT_CI.rerunFailed } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const known = Array.isArray(kinds) && kinds.every((kind) => (CI_KINDS as readonly unknown[]).includes(kind))
  const wait = waitMinutes === null || (Number.isInteger(waitMinutes) && (waitMinutes as number) >= 0)
  if (typeof guard !== 'boolean' || !known || !wait || typeof recheckMain !== 'boolean' || typeof fixTask !== 'boolean' || typeof rerunFailed !== 'boolean') throw fail('request.required', { field: 'ci' })
  return { guard, kinds: kinds as CiKind[], waitMinutes: waitMinutes as number | null, recheckMain, fixTask, rerunFailed }
}

export function accountOf(body: Record<string, unknown>): string {
  if (typeof body.account !== 'string' || body.account === '') throw fail('request.required', { field: 'account' })
  return body.account
}

export function appOf(body: Record<string, unknown>): string {
  if (typeof body.app !== 'string' || body.app === '') throw fail('request.required', { field: 'app' })
  return body.app
}

export function editChoiceOf(raw: unknown): EditChoice {
  if (!(EDIT_CHOICES as readonly unknown[]).includes(raw)) throw fail('request.required', { field: 'choice' })
  return raw as EditChoice
}

export function nameOf(body: Record<string, unknown>): string {
  if (typeof body.name !== 'string' || body.name === '') throw fail('request.required', { field: 'name' })
  return body.name
}

export function secretValuesOf(raw: unknown): Record<string, string | null> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw fail('request.required', { field: 'values' })
  for (const [name, value] of Object.entries(raw)) if (value !== null && typeof value !== 'string') throw fail('request.required', { field: name })
  return raw as Record<string, string | null>
}

/** The values of a secret request's fields: a name and its text; a missing or empty one is left out. */
export function givenValuesOf(raw: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(secretValuesOf(raw)).filter((entry): entry is [string, string] => entry[1] !== null && entry[1] !== ''))
}

export function noticeKindOf(raw: unknown): NoticeKind {
  if (!isNoticeKind(raw)) throw fail('request.required', { field: 'kind' })
  return raw
}

/** The rules file of a `rules/set` request; Even Keel has only the shared ones, a project its own too. */
export function ruleRefOf(body: Record<string, unknown>, project: string | null): RuleRef {
  const rule = ruleOfKey(`${String(body.place)}:${String(body.file)}`)
  if (rule === undefined) throw fail('request.required', { field: body.place === 'user' || body.place === 'project' ? 'file' : 'place' })
  if (project === null && rule.place === 'project') throw fail('request.required', { field: 'project' })
  return rule
}

/** The switches a `rules/set` request names, `null` — back to what the level inherits. */
export function rulePatchOf(raw: unknown): RuleFilePatch {
  const named = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : []
  const nulls = named.filter(([, value]) => value === null)
  const known = nulls.every(([field]) => Object.hasOwn(DEFAULT_RULE_SWITCHES, field))
  const given = ruleSwitchesOf(Object.fromEntries(named.filter(([, value]) => value !== null)))
  if (named.length === 0 || !known || given === null) throw fail('request.required', { field: 'switches' })
  return { ...given, ...(Object.fromEntries(nulls) as RuleFilePatch) }
}

export function optionalProjectOf(body: Record<string, unknown>): string | undefined {
  return body.project === undefined || body.project === null ? undefined : projectOf(body)
}

export function choiceOf(raw: unknown): 'on' | 'off' | null {
  if (raw !== 'on' && raw !== 'off' && raw !== null) throw fail('request.required', { field: 'choice' })
  return raw
}

export function tallyModeOf(raw: unknown): TallyMode {
  if (!isTallyMode(raw)) throw fail('request.required', { field: 'mode' })
  return raw
}

export function tallyDraftOf(raw: unknown): TallyServerDraft | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('request.required', { field: 'server' })
  const fields = raw as Record<string, unknown>
  const [host, port, name, readerPassword, writerPassword] = (['host', 'port', 'name', 'readerPassword', 'writerPassword'] as const).map((field) => textOf(fields[field], field))
  return { host: host!, port: port!, name: name!, readerPassword: readerPassword!, writerPassword: writerPassword! }
}

/** An entry as `.mcp.json` writes it; the package service checks it has a command or a url. */
export function serverOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw fail('request.required', { field: 'server' })
  return raw as Record<string, unknown>
}

export function codeOf(body: Record<string, unknown>): string {
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  if (code === '') throw fail('request.required', { field: 'code' })
  return code
}

export function listOf(body: Record<string, unknown>, code: Extract<NoticeCode, 'request.taskList' | 'request.projectList' | 'request.milestoneList'>): string[] {
  const { order } = body
  if (!Array.isArray(order) || !order.every((item) => typeof item === 'string')) throw fail(code, {})
  return order
}

/** The rail's folders of `chain/queue`; `undefined` — the order alone, the folders stay. */
export function foldersOf({ folders }: Record<string, unknown>): ProjectFolder[] | undefined {
  if (folders === undefined) return undefined
  if (!Array.isArray(folders)) throw fail('request.projectList', {})
  return folders.map((each) => {
    const { id, name, projects } = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || id.length > FOLDER_ID_LENGTH || !Array.isArray(projects) || !projects.every((project) => typeof project === 'string')) throw fail('request.projectList', {})
    const named = typeof name === 'string' ? name.trim().slice(0, FOLDER_NAME_LENGTH) : ''
    return { id, name: named === '' ? null : named, projects }
  })
}

const FOLDER_ID_LENGTH = 64

/** What the page tells of a recording besides its sound (BTN-1905); a malformed field is left out, an older page sends none. */
export function recordingDetailsOf(body: Record<string, unknown>): RecordingDetails {
  const { languages, ms } = body
  return {
    ...(Array.isArray(languages) && languages.every((item) => typeof item === 'string') ? { languages: languages as string[] } : {}),
    ...(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? { ms } : {}),
  }
}

/** A clone asked or refused outright; anything else — the folder decides (BTN-1298): a clone into a free one, a clone there taken. */
export const cloneOf = (value: unknown): boolean | 'auto' => (typeof value === 'boolean' ? value : 'auto')

/** The projects of "Connect" in the window "Add a machine" (BTN-1263): each with clone or not and its folder, if named. */
export function joinRequestsOf(body: Record<string, unknown>): JoinRequest[] {
  const { projects } = body
  if (!Array.isArray(projects) || projects.length === 0) throw fail('request.projectList', {})
  return projects.map((item: unknown) => {
    const entry = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    const folder = typeof entry.folder === 'string' ? entry.folder.trim() : ''
    return { project: projectOf(entry), clone: cloneOf(entry.clone), ...(folder !== '' && { folder }) }
  })
}

/** The card "Other projects' memory" (BTN-1648): a list, maybe empty, of a project and a folder's path on the machine. */
export function memoryFoldersOf(value: unknown): Array<{ project: string; folder: string }> {
  if (!Array.isArray(value)) throw fail('request.required', { field: 'folders' })
  return value.map((item: unknown) => {
    const entry = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    return { project: projectOf(entry), folder: textOf(entry.folder, 'folder') }
  })
}


