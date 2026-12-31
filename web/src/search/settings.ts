import { WORDS } from '../../../src/dictation/words.js'
import { NOTICE_KINDS, PROJECT_KINDS, type NoticeKind } from '../../../src/notice/kinds.js'
import { PROTECTION_GROUPS } from '../../../src/sessions/protection.js'
import { BUILTIN } from '../../../src/builtin/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { noticeTexts } from '../i18n/notice-choices.js'
import { notifyTexts } from '../i18n/notify-texts.js'
import { protectionMessages } from '../i18n/protection.js'
import { reportTexts } from '../i18n/report-texts.js'
import { severalMachines } from '../machineView.js'
import type { GroupId as ProjectGroup } from '../pages/projectSettingsDraft.js'
import { SHARE_KEYS } from '../pages/settingsParts.js'
import type { GroupId as SharedGroup } from '../pages/sharedGroups.js'

/**
 * The settings the search bar finds (BTN-2087): each field by its label on the page, in the page's language, its help
 * matched with a lower weight. A field is found on the page by the same label, so an entry here must give the text the
 * page draws. `coverage.test.ts` draws every tab and fails on a field no entry finds (BTN-2090).
 */
export interface SettingEntry<G extends string> {
  /** Stable across languages: the address's `?setting=` and "Recent" keep it. */
  id: string
  group: G
  label: () => string
  hint?: () => string
  /**
   * The labels of the pieces drawn inside this setting (a table's columns, a list of switches, a time's ends): matched
   * as its help is, the landing goes to the setting itself.
   */
  parts?: (state: EvenKeelState) => readonly string[]
  /** Whether the page draws the field in this state; found only then. Without it — always. */
  when?: (state: EvenKeelState) => boolean
}

type More = Pick<SettingEntry<string>, 'parts' | 'when'>

const entry = <G extends string>(group: G, id: string, label: () => string, hint?: () => string, more: More = {}): SettingEntry<G> => ({
  id,
  group,
  label,
  ...(hint !== undefined && { hint }),
  ...more,
})

/** The text a setting is matched by below its label: its help and its pieces' labels. */
export function hintOf(entry: SettingEntry<string>, state: EvenKeelState): string | undefined {
  const all = [entry.hint?.(), ...(entry.parts?.(state) ?? [])].filter((each): each is string => each !== undefined && each !== '')
  return all.length === 0 ? undefined : all.join('\n')
}

/** What a launch is chosen by, the same on both pages. */
const launchParts = () => [t.settings.provider, t.settings.model, t.settings.account]
const profileParts = () => [t.launch.editor.model, t.launch.editor.effort, t.launch.editor.window, t.launch.editor.prompt]
/** Every switch of Protection and its notes. */
const protectionParts = () => {
  const text = protectionMessages()
  return [text.inherit, ...PROTECTION_GROUPS.map((group) => text.groups[group]), text.allTrackers, text.limitsLabel]
}
/** The switches of each rules file, the same on both pages. */
const ruleFileParts = () => [t.settings.ruleFiles.on, t.settings.ruleFiles.strict, t.settings.standards.shots, t.settings.ruleFiles.except]
const shareParts = () => SHARE_KEYS.map((key) => t.shared[key])
/** What the window of a source holds; the switches of the labels and the components are only in the built-in tracker's (BTN-2279). */
const feedParts = (state: EvenKeelState) => [
  t.settings.ruleStatuses,
  t.settings.ruleLabels,
  t.settings.milestones,
  ...(state.trackers.some((view) => view.kind === BUILTIN) ? [t.components.sessions, t.labels.sessions] : []),
]
/** What the window of the report settings holds. */
const reportParts = () => {
  const text = reportTexts()
  return [text.on, text.everyDay, text.everyWeek, text.what, ...Object.values(text.blocks).map(([label]) => label!)]
}
/** The project's place in each tracker, its label naming the tracker. */
const trackerParts = (state: EvenKeelState) => [
  t.profiles.field,
  t.wizard.trackerField,
  ...state.profiles.kinds.filter((kind) => kind.tracker).map((kind) => t.settings.trackerProject(kind.kind, kind.title)),
]
/** A banner's switch: its own entry, so "branch protection" lands on it. */
const notice = <G extends string>(group: G) => (kind: NoticeKind) => entry(group, `notice.${kind}`, () => noticeTexts().kinds[kind])
const SHARED_NOTICE_KINDS = (Object.keys(NOTICE_KINDS) as NoticeKind[]).filter((kind) => kind !== 'cli.versions')
/** With machines elsewhere the shared `parallel` is this machine's capacity, set on its page (BTN-1272). */
const capacityOwn = (state: EvenKeelState) => severalMachines(state) && state.ownMachine !== undefined

/** A choice of a dictation card with what it needs, found while another one is picked too. */
const dictationParts = (card: 'live' | 'recording', mode: 'google' | 'classifier') => [t.dictation.who, t.dictation.modes[mode], t.dictation.modeHints[mode], t.dictation.modes.own, t.dictation[card].own, t.dictation.address, t.dictation.key, t.dictation.model]

/** The fields of Even Keel's own settings page, by its groups. */
export const SHARED_ENTRIES: readonly SettingEntry<SharedGroup>[] = [
  entry('trackers', 'profiles', () => t.profiles.title, () => t.profiles.hint),
  entry('packages', 'catalog', () => t.packages.catalog, () => t.packages.catalogHint),
  entry('packages', 'looseKeys', () => t.packages.looseKeys, () => t.packages.looseKeysTip),
  entry('chain', 'unattended', () => t.status.unattended, () => t.status.unattendedHint),
  entry('chain', 'quietMinutes', () => t.settings.quietMinutes, () => t.settings.quietMinutesHint),
  entry('chain', 'wakeMinutes', () => t.settings.wakeMinutes, () => t.settings.wakeMinutesHint),
  entry('chain', 'parallel', () => t.shared.parallel, () => t.shared.parallelHint, { when: (state) => !capacityOwn(state) }),
  entry('chain', 'capacity', () => t.machinePage.capacityOwn, () => t.machinePage.sharedHint, { when: capacityOwn }),
  entry('chain', 'switchOnLimit', () => t.shared.switchOnLimit, () => t.shared.switchOnLimitHint, { when: severalMachines }),
  entry('chain', 'brief', () => t.settings.brief, () => t.settings.briefHint),
  entry('chain', 'fillMilestone', () => t.settings.fillMilestone, () => t.settings.fillMilestoneHint),
  entry('chain', 'defaultGit', () => t.shared.defaultGit, () => t.shared.defaultGitHint),
  entry('rules', 'statuses', () => t.settings.ruleStatuses, () => t.settings.ruleStatusesHint),
  entry('rules', 'labels', () => t.settings.ruleLabels, () => t.settings.ruleLabelsHint),
  entry('rules', 'milestones', () => t.settings.milestones, () => t.settings.milestonesHint),
  // A tracker profile's rules are a tab of the rules group (BTN-66): found by their labels, landing on the switch of whose rules.
  entry('rules', 'ruleScopes', () => t.shared.ruleScopes, undefined, {
    parts: () => [t.profiles.moves.title, t.profiles.moves.start, t.profiles.moves.review, t.profiles.moves.done],
    when: (state) => state.profiles.profiles.some((profile) => state.profiles.kinds.some((kind) => kind.kind === profile.kind && kind.tracker)),
  }),
  entry('models', 'execution', () => t.shared.execution, () => t.shared.executionHint, { parts: () => [t.shared.cli] }),
  entry('models', 'cliCheck', () => t.shared.cliCheck, () => t.shared.cliCheckHint),
  entry('models', 'claudeResets', () => t.shared.claudeResets, () => t.shared.claudeResetsHint),
  entry('models', 'prompt', () => t.settings.prompt, () => t.shared.promptHint),
  entry('models', 'promptLanguage', () => t.shared.promptLanguage),
  entry('launch', 'launch', () => t.launch.choice, () => t.launch.choiceHint, { parts: launchParts }),
  // The fields of a profile are in its editor: found by their labels, landing on the list.
  entry('launch', 'launchProfiles', () => t.launch.profiles, undefined, { parts: profileParts }),
  entry('machines', 'machinesAddress', () => t.shared.machinesAddress, () => t.shared.machinesAddressHint),
  // With several machines "+ Machine" is at the foot of the machines panel instead.
  entry('machines', 'addMachine', () => t.machines.title, () => t.machines.addHint, { when: (state) => !severalMachines(state) }),
  entry('dictation', 'dictationLive', () => t.dictation.live.title, () => t.dictation.live.hint, { parts: () => dictationParts('live', 'google') }),
  entry('dictation', 'dictationRecording', () => t.dictation.recording.title, () => t.dictation.recording.hint, { parts: () => dictationParts('recording', 'classifier') }),
  entry('dictation', 'dictationFillers', () => t.dictation.words.fillers, () => t.dictation.words.fillersHint),
  entry('dictation', 'dictationWords', () => t.dictation.words.own, () => t.dictation.words.ownHint(WORDS.join(', '))),
  entry('dictation', 'dictationFixes', () => t.dictation.words.fixes, () => t.dictation.words.fixesHint),
  entry('sessions', 'trim', () => t.status.trim, () => t.status.trimHint),
  entry('sessions', 'hiddenSkills', () => t.shared.hiddenSkills, () => t.shared.hiddenSkillsHint),
  // The whole section: the menu of a tab leads to it.
  entry('sessions', 'browser', () => t.shared.sections.browser, () => t.shared.browserHint),
  entry('sessions', 'browserAskForeign', () => t.shared.browserAskForeign, () => t.shared.browserAskForeignHint),
  entry('sessions', 'browserAskRisky', () => t.shared.browserAskRisky, () => t.shared.browserAskRiskyHint),
  entry('sessions', 'browserRisky', () => t.shared.browserRisky, () => t.shared.browserRiskyHint),
  entry('sessions', 'browserAskSend', () => t.shared.browserAskSend, () => t.shared.browserAskSendHint),
  entry('sessions', 'browserAskFiles', () => t.shared.browserAskFiles, () => t.shared.browserAskFilesHint),
  entry('sessions', 'ruleFiles', () => t.settings.ruleFiles.title, () => t.settings.ruleFiles.hint, { parts: ruleFileParts }),
  entry('sessions', 'protection', () => protectionMessages().title, () => protectionMessages().hint, { parts: protectionParts }),
  entry('sessions', 'context', () => t.shared.context, () => t.shared.contextHint, { parts: () => [t.shared.contextWarn, t.shared.contextDanger] }),
  entry('sessions', 'contextHandoffs', () => t.shared.contextHandoffs, () => t.shared.contextHandoffsHint),
  entry('sessions', 'checkpointTokens', () => t.shared.checkpointTokens, () => t.shared.checkpointTokensHint),
  entry('sessions', 'checkpointShares', () => t.shared.checkpointShares, () => t.shared.checkpointSharesHint, { parts: shareParts }),
  entry('sessions', 'cacheTtl', () => t.shared.cacheTtl, () => t.shared.cacheTtlHint),
  entry('sessions', 'keepWarm', () => t.shared.keepWarm, () => t.shared.keepWarmHint),
  entry('sessions', 'chatSessions', () => t.shared.chatSessions, () => t.shared.chatSessionsHint),
  entry('ci', 'guard', () => t.settings.guard, () => t.settings.guardHint),
  entry('ci', 'kinds', () => t.settings.ci, () => t.settings.ciHint),
  entry('ci', 'wait', () => t.settings.ciWait, () => t.settings.ciWaitHint),
  entry('ci', 'recheck', () => t.settings.recheckMain, () => t.settings.recheckMainHint),
  entry('ci', 'fixTask', () => t.settings.fixTask, () => t.settings.fixTaskHint),
  entry('ci', 'rerun', () => t.settings.rerunFailed, () => t.settings.rerunFailedHint),
  entry('ci', 'landingHold', () => t.settings.landingHold, () => t.settings.landingHoldHint),
  entry('notify', 'quiet', () => notifyTexts().quietOn, () => notifyTexts().quietHint, { parts: () => [notifyTexts().from, notifyTexts().to, notifyTexts().zone] }),
  entry('notify', 'urgent', () => notifyTexts().urgent, () => notifyTexts().urgentHint),
  entry('notify', 'preview', () => notifyTexts().preview, () => notifyTexts().previewHint),
  entry('notify', 'resetDays', () => notifyTexts().resetDays, () => notifyTexts().resetDaysHint),
  ...SHARED_NOTICE_KINDS.map(notice('notices' as const)),
  entry('page', 'language', () => t.shared.language),
  entry('page', 'theme', () => t.shared.theme, () => t.shared.themeHint),
  entry('page', 'updatesCheck', () => t.shared.updatesCheck, () => t.shared.updatesCheckHint),
  entry('page', 'updatesNotify', () => t.shared.updatesNotify, () => t.shared.updatesNotifyHint),
  entry('page', 'browserVideo', () => t.shared.browserVideo, () => t.shared.browserVideoHint),
  entry('page', 'attachmentLimit', () => t.shared.attachmentLimit, () => t.shared.attachmentLimitHint),
  entry('signIn', 'allowedHosts', () => t.shared.allowedHosts, () => t.shared.allowedHostsHint),
  entry('signIn', 'ownerKey', () => t.secrets.token, () => t.secrets.tokenHint),
  entry('database', 'stateDb', () => t.stateDb.where, () => t.stateDb.whereHint, { parts: () => [t.stateDb.modes.local, t.stateDb.modes.server] }),
  entry('backup', 'backupDir', () => t.shared.backupDir, () => t.shared.backupDirHint),
  entry('backup', 'backupKeep', () => t.shared.backupKeep, () => t.shared.backupKeepHint),
  entry('backup', 'memoryMirror', () => t.shared.memoryMirror, () => t.shared.memoryMirrorHint),
  entry('stats', 'tally', () => t.tally.where, () => t.tally.whereHint),
  entry('stats', 'classifier', () => t.secrets.classifier, () => t.secrets.classifierHint, { parts: () => [t.secrets.llmUrl, t.secrets.llmKey, t.secrets.llmModel] }),
  entry('stats', 'compare', () => t.shared.compare, () => t.shared.compareHint, { parts: () => [t.shared.minTasks, t.shared.minSessions, t.shared.days] }),
  entry('stats', 'otherBelow', () => t.shared.otherBelow, () => t.shared.otherBelowHint),
  entry('stats', 'moves', () => t.shared.moves, () => t.shared.movesHint),
  entry('stats', 'leaks', () => t.leaks.settingsRow),
]

/** The fields of a project's settings panel, by its tabs. */
export const PROJECT_ENTRIES: readonly SettingEntry<ProjectGroup>[] = [
  entry('repo', 'name', () => t.project.name, () => t.project.nameHint),
  entry('repo', 'repo', () => t.settings.repo, () => t.settings.repoHint),
  entry('repo', 'branch', () => t.settings.branch, () => t.settings.branchHint),
  entry('repo', 'changelog', () => t.settings.changelog, () => t.settings.changelogHint),
  entry('repo', 'priority', () => t.settings.priority, () => t.settings.priorityHint),
  entry('repo', 'waitForTasks', () => t.settings.waitForTasks, () => t.settings.waitForTasksHint),
  entry('repo', 'testProject', () => t.settings.testProject, () => t.settings.testProjectHint),
  entry('repo', 'slot', () => t.settings.slot, () => t.settings.slotHint),
  // "Carry the agent" shows only once the project merges into another: a piece of that field.
  entry('repo', 'mergeInto', () => t.settings.mergeInto, () => t.settings.mergeIntoHint, { parts: () => [t.settings.carryAgent] }),
  entry('repo', 'color', () => t.settings.color, () => t.settings.colorHint, { parts: () => [t.settings.colorOwn, t.settings.colorPalette] }),
  entry('tracker', 'tracker', () => t.wizard.trackerPick, () => t.wizard.trackerPickHint, { parts: trackerParts }),
  entry('tracker', 'intakeLabel', () => t.settings.intakeLabel, () => t.settings.intakeLabelHint),
  entry('tracker', 'fillMilestone', () => t.settings.fillMilestone, () => t.settings.fillMilestoneHint),
  // The rules are in the window the source's "Configure" opens: found by their labels, landing on the card of the sources.
  entry('tracker', 'feeds', () => t.settings.feeds, () => t.settings.feedsHint, { parts: feedParts }),
  entry('sessions', 'launch', () => t.launch.choice, () => t.launch.choiceProjectHint, { parts: launchParts }),
  entry('sessions', 'continueCutOff', () => t.settings.continueCutOff, () => t.settings.continueCutOffHint),
  entry('sessions', 'quietMinutes', () => t.settings.quietMinutes, () => t.settings.quietMinutesHint),
  entry('sessions', 'wakeMinutes', () => t.settings.wakeMinutes, () => t.settings.wakeMinutesHint),
  entry('sessions', 'brief', () => t.settings.brief, () => t.settings.briefHint),
  entry('sessions', 'prompt', () => t.settings.prompt, () => t.settings.promptHint),
  entry('sessions', 'promptLanguage', () => t.shared.promptLanguage),
  entry('sessions', 'beforeStart', () => t.settings.beforeStart, () => t.settings.beforeStartHint),
  entry('sessions', 'ruleFiles', () => t.settings.ruleFiles.title, () => t.settings.ruleFiles.hint, { parts: ruleFileParts }),
  entry('sessions', 'standards', () => t.settings.standards.title, () => t.settings.standards.hint, {
    parts: () => [t.settings.standards.doc, t.settings.standards.files, t.settings.standards.except, t.settings.standards.shots],
  }),
  entry('sessions', 'browserOwn', () => t.settings.browser.own, () => t.settings.browser.ownHint),
  entry('sessions', 'browserAllowed', () => t.settings.browser.allowed, () => t.settings.browser.allowedHint, { when: (state) => state.config.shared.browserAskForeign }),
  entry('sessions', 'protection', () => protectionMessages().title, () => protectionMessages().hint, { parts: protectionParts }),
  entry('sessions', 'contextHandoffs', () => t.shared.contextHandoffs, () => t.shared.contextHandoffsHint),
  entry('sessions', 'checkpointTokens', () => t.shared.checkpointTokens, () => t.shared.checkpointTokensHint),
  entry('sessions', 'checkpointShares', () => t.shared.checkpointShares, () => t.shared.checkpointSharesHint, { parts: shareParts }),
  entry('sessions', 'cacheTtl', () => t.shared.cacheTtl, () => t.shared.cacheTtlHint),
  entry('ci', 'guard', () => t.settings.guard, () => t.settings.guardHint),
  entry('ci', 'check', () => t.settings.check, () => t.settings.checkHint),
  entry('ci', 'afterGreen', () => t.settings.afterGreen, () => t.settings.afterGreenHint),
  entry('ci', 'kinds', () => t.settings.ci, () => t.settings.ciHint),
  entry('ci', 'wait', () => t.settings.ciWait, () => t.settings.ciWaitHint),
  entry('ci', 'recheck', () => t.settings.recheckMain, () => t.settings.recheckMainHint),
  entry('ci', 'fixTask', () => t.settings.fixTask, () => t.settings.fixTaskHint),
  entry('ci', 'rerun', () => t.settings.rerunFailed, () => t.settings.rerunFailedHint),
  entry('ci', 'landingHold', () => t.settings.landingHold, () => t.settings.landingHoldHint),
  entry('ci', 'pullRequests', () => t.settings.pullRequests, () => t.settings.pullRequestsHint),
  entry('machines', 'width', () => t.pool.width, () => t.pool.widthHint, { when: severalMachines }),
  entry('machines', 'componentLanes', () => t.pool.componentLanes, () => t.pool.componentLanesHint, { when: severalMachines }),
  entry('notices', 'notify', () => notifyTexts().projectTitle, undefined, { parts: () => [notifyTexts().project] }),
  // The schedule and the blocks are in the window "Set up" opens: found by their labels, landing on the row.
  entry('notices', 'reports', () => reportTexts().title, () => reportTexts().setUpHint, { parts: reportParts }),
  ...PROJECT_KINDS.map(notice('notices' as const)),
]

/**
 * A field of a machine's page (`/machines/<id>`) or of a project's machine view (BTN-2094). Which machine it is changes
 * a label (the hub's own capacity) and whether the field is drawn at all.
 */
export interface MachineEntry {
  /** Stable across languages, as `SettingEntry.id`. */
  id: string
  label: (own: boolean) => string
  hint?: (own: boolean) => string
  parts?: () => readonly string[]
  /** Drawn only for a machine elsewhere, never for the hub's own. */
  elsewhere?: true
}

/** The text a machine's field is matched by below its label, as `hintOf`. */
export function machineHintOf(entry: MachineEntry, own: boolean): string | undefined {
  const all = [entry.hint?.(own), ...(entry.parts?.() ?? [])].filter((each): each is string => each !== undefined && each !== '')
  return all.length === 0 ? undefined : all.join('\n')
}

/** The settings card of a machine's page. */
export const MACHINE_PAGE_ENTRIES: readonly MachineEntry[] = [
  {
    id: 'capacity',
    label: (own) => (own ? t.machinePage.capacityOwn : t.machinePage.capacity),
    hint: (own) => (own ? t.machinePage.capacityOwnHint : t.machinePage.capacityHint),
  },
  { id: 'color', label: () => t.machinePage.color, hint: () => t.machinePage.colorHint, parts: () => [t.machinePage.colorOwn, t.machinePage.colorPalette] },
  { id: 'ownConfig', label: () => t.machinePage.ownConfig, hint: () => t.machinePage.ownConfigHint },
]

/**
 * A project's settings panel with a machine picked in the header: the machine in the project, then its own values. The
 * ids differ from `PROJECT_ENTRIES`' on the same address.
 */
export const MACHINE_VIEW_ENTRIES: readonly MachineEntry[] = [
  { id: 'machine.folder', label: () => t.machinePanel.view.folder, hint: () => t.machinePanel.view.folderHint },
  { id: 'machine.pool', label: () => t.machinePanel.view.pool, hint: () => t.machinePanel.view.poolHint },
  { id: 'machine.launch', label: () => t.launch.level.project, hint: () => t.launch.level.projectHint, parts: launchParts, elsewhere: true },
  { id: 'machine.git', label: () => t.machinePanel.view.git, hint: () => t.machinePanel.view.gitHint },
  { id: 'machine.packages', label: () => t.machinePanel.view.packages, hint: () => t.machinePanel.view.packagesHint },
  ...(['beforeStart', 'check', 'afterGreen'] as const).map(
    (key): MachineEntry => ({ id: `machine.${key}`, label: () => t.machinePanel.view.own.lists[key], hint: () => t.machinePanel.view.own.listHint, elsewhere: true }),
  ),
  { id: 'machine.afterGreenOff', label: () => t.machinePanel.view.own.afterGreenOff, elsewhere: true },
  {
    id: 'machine.servers',
    label: () => t.machinePanel.view.own.servers,
    hint: () => t.machinePanel.view.own.serversHint,
    parts: () => [t.machinePanel.view.own.command, t.machinePanel.view.own.args],
    elsewhere: true,
  },
]

/** The address parameter that names a setting to land on: `?setting=<id>`. */
export const SETTING_PARAM = 'setting'

/** A field of the settings on the page by its label, or the card a title heads; `null` — not drawn (yet). */
export function settingField(root: string, label: string): HTMLElement | null {
  const scope = document.querySelector(root)
  if (scope === null) return null
  const same = (each: Element) => each.textContent?.trim() === label
  const head = [...scope.querySelectorAll('.settings__label')].find(same)
  // A head outside any field's box (a machine's package servers) lands on the block it heads.
  if (head !== undefined) return head.closest<HTMLElement>('.settings__line, .settings__stack, .settings__field, fieldset') ?? head.closest('.settings__head-row')?.parentElement ?? null
  return [...scope.querySelectorAll('.settings__heading-title')].find(same)?.closest<HTMLElement>('.settings__section') ?? null
}
