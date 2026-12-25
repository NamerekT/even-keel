import { useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router'
import { REPORT_PARAM } from '../../../src/reports/model.js'

/** The address parameters of the archive and of the settings of reports, each naming its project. */
export const REPORTS_PARAM = 'reports'
export const REPORT_SETTINGS_PARAM = 'report-settings'

/** What a step of the history holds: a window of the reports was opened by it. */
interface ReportStep {
  report?: boolean
}

export interface ReportAddress {
  /** The reports of the open window, one a project; empty — it is closed. */
  reports: string[]
  /** The project whose archive is open, under a report opened from it. */
  archive: string | null
  /** The project whose report settings are open, over the rest. */
  settings: string | null
  open: (report: string) => void
  /** All the project's reports: in place of the open one, or the archive it was opened from. */
  showAll: (project: string) => void
  showSettings: (project: string) => void
  /** Closes the top window alone. */
  close: () => void
}

/** The windows of the reports as the address names them: each opens as a step of the history, so "back" closes the top one. */
export function reportAddress(location: Location, navigate: NavigateFunction): ReportAddress {
  const search = new URLSearchParams(location.search)
  const reports = (search.get(REPORT_PARAM) ?? '').split(',').filter((id) => id !== '')
  const archive = search.get(REPORTS_PARAM)
  const settings = search.get(REPORT_SETTINGS_PARAM)
  const step = (location.state as ReportStep | null)?.report === true
  const go = (change: (next: URLSearchParams) => void, inPlace = false) => {
    const next = new URLSearchParams(location.search)
    change(next)
    navigate({ search: next.toString(), hash: location.hash }, { state: inPlace ? location.state : { report: true }, replace: inPlace })
  }
  const close = () => {
    if (step) return void navigate(-1)
    go((next) => next.delete(settings !== null ? REPORT_SETTINGS_PARAM : reports.length > 0 ? REPORT_PARAM : REPORTS_PARAM), true)
  }
  return {
    reports,
    archive,
    settings,
    open: (report) => go((next) => next.set(REPORT_PARAM, report)),
    showAll: (project) => {
      if (reports.length > 0 && archive === project) return close()
      go((next) => {
        next.delete(REPORT_PARAM)
        next.set(REPORTS_PARAM, project)
      }, reports.length > 0)
    },
    showSettings: (project) => go((next) => next.set(REPORT_SETTINGS_PARAM, project)),
    close,
  }
}

export const useReportAddress = (): ReportAddress => reportAddress(useLocation(), useNavigate())
