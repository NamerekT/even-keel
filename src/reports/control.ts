import { fail } from '../notice/notice.js'
import type { NotifySettings } from '../notify/model.js'
import type { Report, ReportList, ReportPage, ReportPageQuery, ReportSettings } from './model.js'
import { reportSettingsOf } from './settings.js'
import type { ReportStore } from './store.js'

/** What the page reads and sets of a project's reports (`docs/reports.md`). */
export interface ReportsControl {
  list(project: string): Promise<ReportList>
  page(query: ReportPageQuery): Promise<ReportPage>
  /** One report whole; `accounts` — whether the asker may see the hub's accounts, else the report has none. */
  get(project: string, id: string, accounts: boolean): Promise<Report>
  /** Checked and written whole; the first turn-on brings their notifications too. */
  save(project: string, settings: unknown): void
}

export interface ReportsControlDeps {
  store: ReportStore
  settings(project: string): ReportSettings
  save(project: string, settings: ReportSettings): void
  notifications(): NotifySettings
  saveNotifications(settings: NotifySettings): void
  log(line: string): void
}

export function reportsControl({ store, ...deps }: ReportsControlDeps): ReportsControl {
  return {
    list: (project) => store.list(project),
    page: (query) => store.page(query),
    async get(project, id, accounts) {
      const report = await store.get(id)
      if (report === null || report.project !== project) throw fail('reports.gone', {})
      return accounts ? report : { ...report, data: { ...report.data, accounts: [] } }
    },
    save(project, value) {
      const settings = reportSettingsOf(value)
      const turnedOn = settings.on && !deps.settings(project).on
      deps.save(project, settings)
      const notifications = deps.notifications()
      if (turnedOn && notifications.channels.some(({ events }) => !events.includes('report'))) {
        deps.saveNotifications({ ...notifications, channels: notifications.channels.map((channel) => ({ ...channel, events: [...new Set([...channel.events, 'report' as const])] })) })
      }
      deps.log(`page: the reports of ${project} are ${settings.on ? 'on' : 'off'}, their settings are written to the config`)
    },
  }
}
