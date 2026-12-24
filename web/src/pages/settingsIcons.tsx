import type { ReactNode } from 'react'
import {
  ArchiveIcon,
  BellIcon,
  BranchIcon,
  ChecklistIcon,
  ChipIcon,
  ColumnsIcon,
  DatabaseIcon,
  KeyIcon,
  MicIcon,
  OrderIcon,
  PageBannerIcon,
  PipelineIcon,
  PlugIcon,
  ServerIcon,
  StackIcon,
  StatsChartIcon,
  SystemThemeIcon,
  TerminalIcon,
} from '../ui/icons.js'
import type { GroupId as ProjectGroupId } from './projectSettingsDraft.js'
import type { GroupId as SharedGroupId } from './sharedGroups.js'

type Icon = () => ReactNode

/**
 * The icon of each settings section (BTN-2062): one section has one icon on `/settings` and in a project's panel,
 * so a section both places have (sessions, CI, machines, notifications, the tracker) takes it from here.
 */
const TRACKER: Icon = ColumnsIcon
const SESSIONS: Icon = TerminalIcon
const CI: Icon = PipelineIcon
const MACHINES: Icon = ServerIcon
const NOTIFICATIONS: Icon = BellIcon

export const SHARED_ICONS: Record<SharedGroupId, Icon> = {
  trackers: TRACKER,
  models: ChipIcon,
  launch: StackIcon,
  packages: PlugIcon,
  machines: MACHINES,
  dictation: MicIcon,
  chain: OrderIcon,
  rules: ChecklistIcon,
  sessions: SESSIONS,
  ci: CI,
  notify: NOTIFICATIONS,
  notices: PageBannerIcon,
  page: SystemThemeIcon,
  signIn: KeyIcon,
  database: DatabaseIcon,
  backup: ArchiveIcon,
  stats: StatsChartIcon,
}

export const PROJECT_ICONS: Record<ProjectGroupId, Icon> = {
  repo: BranchIcon,
  tracker: TRACKER,
  sessions: SESSIONS,
  ci: CI,
  machines: MACHINES,
  notices: NOTIFICATIONS,
}
