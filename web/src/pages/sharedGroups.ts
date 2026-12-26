import { RULE_KEYS, SHARE_KEYS } from './settingsParts.js'
import { providerKeys } from './settingsRun.js'
import { EXECUTED } from './sharedSettingsForm.js'

/** The groups of the shared settings, in the menu's order, each with the config keys its draft holds. */
export const GROUPS = [
  // The connections before the rules over them (BTN-355); a profile is applied on its own and never kept in a draft.
  { id: 'trackers', keys: [] },
  {
    id: 'models',
    keys: [...providerKeys('execution', EXECUTED), ...providerKeys('cli'), 'cliCheck', 'claudeResets', 'prompt', 'promptLanguage'],
  },
  // The launch by default goes through the draft; a profile (BTN-2104) is saved by its editor at once.
  { id: 'launch', keys: ['provider', 'profile', ...providerKeys('accounts')] },
  // The catalog of packages (BTN-802): each change is sent at once, no draft.
  { id: 'packages', keys: [] },
  { id: 'machines', keys: ['machinesAddress'] },
  // Who hears the chat microphone (BTN-2379): each card is checked and saved on its own, no draft.
  { id: 'dictation', keys: ['dictationFillers', 'dictationWords', 'dictationFixes'] },
  { id: 'chain', keys: ['quietMinutes', 'wakeMinutes', 'parallel', 'switchOnLimit', 'brief', 'fillMilestone', 'defaultGit'] },
  // The shared rules, together with a switch to the rules of each tracker profile, which are saved apart (BTN-66).
  { id: 'rules', keys: [...RULE_KEYS] },
  { id: 'sessions', keys: ['protection', 'hiddenSkills', 'browserAskForeign', 'browserAskRisky', 'browserRisky', 'browserAskSend', 'browserAskFiles', 'warn', 'danger', 'contextHandoffs', 'checkpointTokens', ...SHARE_KEYS, 'cacheTtl', 'keepWarm', 'chatSessions'] },
  { id: 'ci', keys: ['guard', 'kinds', 'wait', 'recheck', 'fixTask', 'rerun', 'landingHold'] },
  // Notifications to outside channels (BTN-123) and the page's banners (BTN-759): each change applies at once, no draft.
  { id: 'notify', keys: [] },
  { id: 'notices', keys: [] },
  { id: 'page', keys: ['language', 'browserVideo', 'attachmentLimit', 'updatesCheck', 'updatesNotify'] },
  // The page's names go through the draft; passkeys, devices and the owner key (BTN-1619) are each sent at once.
  { id: 'signIn', keys: ['allowedHosts'] },
  // Where the state database is (BTN-2163): checked and applied with a restart on its own, no draft.
  { id: 'database', keys: [] },
  { id: 'backup', keys: ['backupDir', 'backupKeep', 'memoryMirror'] },
  { id: 'stats', keys: ['minTasks', 'minSessions', 'days', 'otherBelow', 'moves'] },
] as const
export type GroupId = (typeof GROUPS)[number]['id']
export const keysOf = (id: GroupId): readonly string[] => GROUPS.find((group) => group.id === id)!.keys

/** The menu's sections, each a captioned list of groups (BTN-2062); together they hold `GROUPS` in its order. */
export const SECTIONS = [
  { id: 'connections', groups: ['trackers', 'models', 'launch', 'packages', 'machines', 'dictation'] },
  { id: 'work', groups: ['chain', 'rules', 'sessions', 'ci'] },
  { id: 'alerts', groups: ['notify', 'notices'] },
  { id: 'hub', groups: ['page', 'signIn', 'database', 'backup', 'stats'] },
] as const satisfies readonly { id: string; groups: readonly GroupId[] }[]
export type SectionId = (typeof SECTIONS)[number]['id']
