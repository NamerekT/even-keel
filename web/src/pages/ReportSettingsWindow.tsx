import { useId } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { REPORT_BLOCKS, type ReportSettings } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say } from '../i18n/index.js'
import { reportTexts } from '../i18n/report-texts.js'
import { projectLabel } from '../state.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { Glide } from '../ui/Glide.js'
import { Select } from '../ui/Select.js'
import { ReportDialog } from './ReportDialog.js'
import { dayCovers, withSchedule } from './reportLook.js'
import { Field, Section, SwitchField } from './settingsParts.js'
import { browserZone, TimeField, zoneName } from './TimeField.js'
import './settings.css'

interface Props {
  state: EvenKeelState
  project: string
  settings: ReportSettings
  busy: boolean
  failure: Notice | null
  onChange: (settings: ReportSettings) => void
  onClose: () => void
}

/** When a project's reports come and what they show; each change is written at once. */
export function ReportSettingsWindow({ state, project, settings, busy, failure, onChange, onClose }: Props) {
  const text = reportTexts()
  const dayId = useId()
  const { on, day, week, blocks } = settings
  const schedule = (patch: Parameters<typeof withSchedule>[1]) => onChange(withSchedule(settings, patch, browserZone()))
  const covers = dayCovers(day)
  const stats = state.tallyHealth.state !== 'off'
  const zoneHint = text.arrivesHint(zoneName(settings.zone ?? browserZone()))
  return (
    <ReportDialog
      look="settings"
      title={text.settingsOf(projectLabel(state, project))}
      failure={<DialogFailure>{failure === null ? null : say(failure)}</DialogFailure>}
      foot={
        <>
          <span className="add-package__spacer" />
          <button type="button" className="button button--primary" onClick={onClose}>
            {text.ready}
          </button>
        </>
      }
      onClose={onClose}
    >
      <Section title={text.when}>
        <SwitchField className="settings__field" label={text.on} hint={text.onHint} checked={on} busy={busy} onChange={(next) => schedule({ on: next })} />
        <div className="report-settings__when">
          <SwitchField className="settings__field" label={text.everyDay} hint={text.everyDayHint} checked={day.on} disabled={!on} busy={busy} onChange={(next) => schedule({ day: { on: next } })} />
          <Glide>
            {day.on && (
              <div className="settings__nested">
                <div className="settings__row">
                  <TimeField label={text.arrives} hint={zoneHint} value={day.at} disabled={!on} onChange={(at) => schedule({ day: { at } })} />
                  <div className="settings__row">
                    <TimeField label={text.from} value={day.from} disabled={!on} onChange={(from) => schedule({ day: { from } })} />
                    <TimeField label={text.to} value={day.to} disabled={!on} onChange={(to) => schedule({ day: { to } })} />
                  </div>
                </div>
                <p className="report-settings__covers">{covers === null ? text.last24 : text.covers(covers.from, covers.to)}</p>
              </div>
            )}
          </Glide>
        </div>
        <div className="report-settings__when">
          <SwitchField className="settings__field" label={text.everyWeek} hint={text.everyWeekHint} checked={week.on} disabled={!on} busy={busy} onChange={(next) => schedule({ week: { on: next } })} />
          <Glide>
            {week.on && (
              <div className="settings__nested">
                <div className="settings__row">
                  <Field
                    className="settings__field"
                    label={text.day}
                    htmlFor={dayId}
                    width="select"
                    control={
                      <Select
                        id={dayId}
                        className="settings__text"
                        value={String(week.day)}
                        disabled={!on}
                        options={[1, 2, 3, 4, 5, 6, 7].map((each) => ({ value: String(each), label: text.weekday(each) }))}
                        onChange={(next) => schedule({ week: { day: Number(next) } })}
                      />
                    }
                  />
                  <TimeField label={text.arrives} hint={zoneHint} value={week.at} disabled={!on} onChange={(at) => schedule({ week: { at } })} />
                </div>
              </div>
            )}
          </Glide>
        </div>
      </Section>
      <Section title={text.what}>
        {REPORT_BLOCKS.map((block) => {
          const off = block === 'cost' && !stats
          return (
            <SwitchField
              key={block}
              className="settings__field"
              label={text.blocks[block][0]}
              hint={text.blocks[block][1]}
              checked={!off && blocks[block]}
              disabled={off}
              busy={busy}
              mark={off && <span className="tag">{text.needsStats}</span>}
              onChange={(next) => onChange({ ...settings, blocks: { ...blocks, [block]: next } })}
            />
          )
        })}
      </Section>
    </ReportDialog>
  )
}
