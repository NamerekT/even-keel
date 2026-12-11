import { t } from '../i18n/index.js'
import { protectionMessages } from '../i18n/protection.js'
import type { GroupId as ProjectGroup } from '../pages/projectSettingsDraft.js'
import type { GroupId as SharedGroup } from '../pages/sharedGroups.js'

/**
 * The settings the search bar finds (BTN-2087): each field by its label on the page, in the page's language, its help
 * matched with a lower weight. A field is found on the page by the same label, so an entry here must give the text the
 * page draws. The list is kept by hand for now; how a new setting is kept from falling out of it is BTN-2090.
 */
export interface SettingEntry<G extends string> {
  /** Stable across languages: the address's `?setting=` and "Recent" keep it. */
  id: string
  group: G
  label: () => string
  hint?: () => string
}

const entry = <G extends string>(group: G, id: string, label: () => string, hint?: () => string): SettingEntry<G> => ({ id, group, label, ...(hint !== undefined && { hint }) })

/** The fields of Even Keel's own settings page, by its groups. */
export const SHARED_ENTRIES: readonly SettingEntry<SharedGroup>[] = [
  entry('chain', 'unattended', () => t.status.unattended, () => t.status.unattendedHint),
  entry('chain', 'parallel', () => t.shared.parallel, () => t.shared.parallelHint),
  entry('chain', 'switchOnLimit', () => t.shared.switchOnLimit, () => t.shared.switchOnLimitHint),
  entry('chain', 'brief', () => t.settings.brief, () => t.settings.briefHint),
  entry('chain', 'fillMilestone', () => t.settings.fillMilestone, () => t.settings.fillMilestoneHint),
  entry('chain', 'defaultGit', () => t.shared.defaultGit, () => t.shared.defaultGitHint),
  entry('rules', 'statuses', () => t.settings.ruleStatuses, () => t.settings.ruleStatusesHint),
  entry('rules', 'labels', () => t.settings.ruleLabels, () => t.settings.ruleLabelsHint),
  entry('rules', 'milestones', () => t.settings.milestones, () => t.settings.milestonesHint),
  entry('models', 'provider', () => t.settings.provider, () => t.shared.providerHint),
  entry('models', 'cliCheck', () => t.shared.cliCheck, () => t.shared.cliCheckHint),
  entry('models', 'prompt', () => t.settings.prompt, () => t.shared.promptHint),
  entry('models', 'modelPrompts', () => t.shared.modelPrompts, () => t.shared.modelPromptsHint),
  entry('models', 'promptLanguage', () => t.shared.promptLanguage),
  entry('machines', 'machinesAddress', () => t.shared.machinesAddress, () => t.shared.machinesAddressHint),
  entry('sessions', 'trim', () => t.status.trim, () => t.status.trimHint),
  entry('sessions', 'hiddenSkills', () => t.shared.hiddenSkills, () => t.shared.hiddenSkillsHint),
  entry('sessions', 'protection', () => protectionMessages().title, () => protectionMessages().hint),
  entry('sessions', 'context', () => t.shared.context, () => t.shared.contextHint),
  entry('sessions', 'contextHandoffs', () => t.shared.contextHandoffs, () => t.shared.contextHandoffsHint),
  entry('sessions', 'checkpointTokens', () => t.shared.checkpointTokens, () => t.shared.checkpointTokensHint),
  entry('sessions', 'checkpointShares', () => t.shared.checkpointShares, () => t.shared.checkpointSharesHint),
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
  entry('page', 'language', () => t.shared.language),
  entry('page', 'theme', () => t.shared.theme, () => t.shared.themeHint),
  entry('page', 'updatesCheck', () => t.shared.updatesCheck, () => t.shared.updatesCheckHint),
  entry('page', 'updatesNotify', () => t.shared.updatesNotify, () => t.shared.updatesNotifyHint),
  entry('page', 'attachmentLimit', () => t.shared.attachmentLimit, () => t.shared.attachmentLimitHint),
  entry('signIn', 'allowedHosts', () => t.shared.allowedHosts, () => t.shared.allowedHostsHint),
  entry('backup', 'backupDir', () => t.shared.backupDir, () => t.shared.backupDirHint),
  entry('backup', 'backupKeep', () => t.shared.backupKeep, () => t.shared.backupKeepHint),
  entry('backup', 'memoryMirror', () => t.shared.memoryMirror, () => t.shared.memoryMirrorHint),
  entry('stats', 'compare', () => t.shared.compare, () => t.shared.compareHint),
  entry('stats', 'otherBelow', () => t.shared.otherBelow, () => t.shared.otherBelowHint),
  entry('stats', 'moves', () => t.shared.moves, () => t.shared.movesHint),
]

/** The fields of a project's settings panel, by its tabs. */
export const PROJECT_ENTRIES: readonly SettingEntry<ProjectGroup>[] = [
  entry('repo', 'name', () => t.project.name, () => t.project.nameHint),
  entry('repo', 'repo', () => t.settings.repo, () => t.settings.repoHint),
  entry('repo', 'branch', () => t.settings.branch, () => t.settings.branchHint),
  entry('repo', 'changelog', () => t.settings.changelog, () => t.settings.changelogHint),
  entry('repo', 'testProject', () => t.settings.testProject, () => t.settings.testProjectHint),
  entry('repo', 'slot', () => t.settings.slot, () => t.settings.slotHint),
  entry('repo', 'mergeInto', () => t.settings.mergeInto, () => t.settings.mergeIntoHint),
  entry('repo', 'carryAgent', () => t.settings.carryAgent, () => t.settings.carryAgentHint),
  entry('repo', 'color', () => t.settings.color, () => t.settings.colorHint),
  entry('tracker', 'intakeLabel', () => t.settings.intakeLabel, () => t.settings.intakeLabelHint),
  entry('tracker', 'fillMilestone', () => t.settings.fillMilestone, () => t.settings.fillMilestoneHint),
  entry('tracker', 'statuses', () => t.settings.ruleStatuses, () => t.settings.ruleStatusesHint),
  entry('tracker', 'labels', () => t.settings.ruleLabels, () => t.settings.ruleLabelsHint),
  entry('tracker', 'milestones', () => t.settings.milestones, () => t.settings.milestonesHint),
  entry('sessions', 'provider', () => t.settings.provider, () => t.settings.providerHint),
  entry('sessions', 'continueCutOff', () => t.settings.continueCutOff, () => t.settings.continueCutOffHint),
  entry('sessions', 'prompt', () => t.settings.prompt, () => t.settings.promptHint),
  entry('sessions', 'beforeStart', () => t.settings.beforeStart, () => t.settings.beforeStartHint),
  entry('sessions', 'standards', () => t.settings.standards.title, () => t.settings.standards.hint),
  entry('sessions', 'protection', () => protectionMessages().title, () => protectionMessages().hint),
  entry('sessions', 'contextHandoffs', () => t.shared.contextHandoffs, () => t.shared.contextHandoffsHint),
  entry('sessions', 'checkpointTokens', () => t.shared.checkpointTokens, () => t.shared.checkpointTokensHint),
  entry('sessions', 'checkpointShares', () => t.shared.checkpointShares, () => t.shared.checkpointSharesHint),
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
  entry('machines', 'width', () => t.pool.width, () => t.pool.widthHint),
  entry('machines', 'componentLanes', () => t.pool.componentLanes, () => t.pool.componentLanesHint),
]

/** The address parameter that names a setting to land on: `?setting=<id>`. */
export const SETTING_PARAM = 'setting'

/** A field of the settings on the page by its label, or the card a title heads; `null` — not drawn (yet). */
export function settingField(root: string, label: string): HTMLElement | null {
  const scope = document.querySelector(root)
  if (scope === null) return null
  const same = (each: Element) => each.textContent?.trim() === label
  const head = [...scope.querySelectorAll('.settings__label')].find(same)
  if (head !== undefined) return head.closest<HTMLElement>('.settings__line, .settings__stack, .settings__field, fieldset')
  return [...scope.querySelectorAll('.settings__heading-title')].find(same)?.closest<HTMLElement>('.settings__section') ?? null
}
