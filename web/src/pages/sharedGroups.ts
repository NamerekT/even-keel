import { RULE_KEYS, SHARE_KEYS } from './settingsParts.js'
import { providerKeys, WINDOW_KEYS } from './settingsRun.js'
import { EXECUTED } from './sharedSettingsForm.js'

/** The groups of the shared settings, in the menu's order, each with the config keys its draft holds. */
export const GROUPS = [
  { id: 'chain', keys: ['parallel', 'switchOnLimit', 'brief', 'fillMilestone', 'defaultGit'] },
  // The connections before the rules over them (BTN-355); a profile is applied on its own and never kept in a draft.
  { id: 'trackers', keys: [] },
  // The shared rules, together with a switch to the rules of each tracker profile, which are saved apart (BTN-66).
  { id: 'rules', keys: [...RULE_KEYS] },
  {
    id: 'models',
    keys: ['provider', ...providerKeys('models'), ...providerKeys('accounts'), ...providerKeys('execution', EXECUTED), ...providerKeys('cli'), ...Object.values(WINDOW_KEYS), 'cliCheck', 'prompt', 'modelPrompts', 'promptLanguage'],
  },
  { id: 'sessions', keys: ['protection', 'hiddenSkills', 'warn', 'danger', 'contextHandoffs', 'checkpointTokens', ...SHARE_KEYS, 'cacheTtl', 'keepWarm', 'chatSessions'] },
  { id: 'ci', keys: ['guard', 'kinds', 'wait', 'recheck', 'fixTask', 'rerun', 'landingHold'] },
  // The catalog of packages (BTN-802): each change is sent at once, no draft.
  { id: 'packages', keys: [] },
  { id: 'page', keys: ['language', 'attachmentLimit', 'updatesCheck', 'updatesNotify'] },
  // The page's names go through the draft; passkeys, devices and the owner key (BTN-1619) are each sent at once.
  { id: 'signIn', keys: ['allowedHosts'] },
  { id: 'machines', keys: ['machinesAddress'] },
  { id: 'backup', keys: ['backupDir', 'backupKeep', 'memoryMirror'] },
  // Notifications to outside channels (BTN-123) and the page's banners (BTN-759): each change applies at once, no draft.
  { id: 'notify', keys: [] },
  { id: 'notices', keys: [] },
  { id: 'stats', keys: ['minTasks', 'minSessions', 'days', 'otherBelow', 'moves'] },
] as const
export type GroupId = (typeof GROUPS)[number]['id']
export const keysOf = (id: GroupId): readonly string[] => GROUPS.find((group) => group.id === id)!.keys
