import { useEffect } from 'react'
import { projectOfReport, type ReportSettings } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import type { ReportAddress } from './reportAddress.js'
import { ReportArchive } from './ReportArchive.js'
import { reportSettings, sameSettings } from './reportLook.js'
import { ReportSettingsWindow } from './ReportSettingsWindow.js'
import { ReportWindow } from './ReportWindow.js'

interface Props {
  state: EvenKeelState
  address: ReportAddress
  onTask: (task: string) => void
  /** The windows are on the page: a task's card the address opened too goes back over them. */
  onShown: () => void
}

/**
 * The windows of the reports in the order they lie: the archive, a report, the settings (BTN-2430). The settings are held
 * here, so the report under them changes at the press, not with the service's answer.
 */
export function ReportWindows({ state, address, onTask, onShown }: Props) {
  const { send, failure } = useCommand()
  const projects = [...new Set([...address.reports.map(projectOfReport), ...(address.settings === null ? [] : [address.settings])])]
  const saved = Object.fromEntries(projects.map((project) => [project, reportSettings(state, project)]))
  const held = useOptimistic<ReportSettings>(saved, (project, settings) => send('reports/settings', { project, settings }), sameSettings)
  const settingsOf = (project: string) => held.shown(project, reportSettings(state, project))
  useEffect(onShown, [])
  return (
    <>
      {address.archive !== null && <ReportArchive key={`archive-${address.archive}`} state={state} project={address.archive} address={address} />}
      {address.reports.length > 0 && <ReportWindow state={state} address={address} settingsOf={settingsOf} onTask={onTask} />}
      {address.settings !== null && (
        <ReportSettingsWindow
          state={state}
          project={address.settings}
          settings={settingsOf(address.settings)}
          busy={held.busy(address.settings)}
          failure={failure}
          onChange={(next) => held.set(address.settings!, next)}
          onClose={address.close}
        />
      )}
    </>
  )
}
