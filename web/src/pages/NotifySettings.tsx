import { useEffect, useId, useMemo, useState } from 'react'
import { DEFAULT_NOTIFY, NOTIFY_PREVIEWS, type NotifyPreview, type QuietHours } from '../../../src/notify/model.js'
import { localTime } from '../../../src/notify/quiet.js'
import { isResetDays } from '../../../src/notify/settings.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say } from '../i18n/index.js'
import { notifyTexts } from '../i18n/notify-texts.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { SectionLabel } from '../ui/blocks.js'
import { Select } from '../ui/Select.js'
import { NoticeSettings } from './NoticeSettings.js'
import { NotifyChannels } from './NotifyChannels.js'
import { NotifyTable } from './NotifyTable.js'
import { Field, FieldHead, Section, SwitchField } from './settingsParts.js'
import './notify.css'

/**
 * Settings → Notifications (BTN-123, `docs/notify.md`): the channels, which events go where, and the quiet hours. Each
 * change is applied at once, no draft.
 */
export function NotifySettings({ state }: { state: EvenKeelState }) {
  const settings = state.config.shared.notifications ?? DEFAULT_NOTIFY
  return (
    <>
      <NotifyChannels state={state} channels={settings.channels} />
      {settings.channels.length > 0 && <NotifyTable channels={settings.channels} />}
      <Quiet quiet={settings.quiet} preview={settings.preview} />
      <Resets days={settings.resetDays} />
    </>
  )
}

/** Project settings → Notifications: whether the project's events are sent at all, then the page's banners of it. */
export function ProjectNotify({ project }: { project: string }) {
  const text = notifyTexts()
  const { state } = useLive()
  const { send, failure } = useCommand()
  const sent = state === null ? undefined : state.config.projects[project]?.notify !== false
  const held = useOptimistic<boolean>(sent === undefined ? {} : { [project]: sent }, (id, on) => send('notify/project', { project: id, on }))
  if (state === null || sent === undefined) return null
  return (
    <>
      <Section title={text.projectTitle}>
        <SwitchField
          className="settings__field"
          label={text.project}
          hint={text.projectHint}
          checked={held.shown(project, sent)}
          busy={held.busy(project)}
          onChange={(on) => held.set(project, on)}
        />
        {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
      </Section>
      <NoticeSettings project={project} />
    </>
  )
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const zoneName = (zone: string) => zone.replaceAll('_', ' ')

const sameQuiet = (a: QuietHours, b: QuietHours) => a.on === b.on && a.from === b.from && a.to === b.to && a.zone === b.zone && a.urgent === b.urgent

/**
 * Every field writes at once (`useOptimistic`): the quiet hours are held as a whole, so quick changes of several fields
 * fold into one command with all of them.
 */
function Quiet({ quiet: saved, preview: savedPreview }: { quiet: QuietHours; preview: NotifyPreview }) {
  const text = notifyTexts()
  const { send, failure } = useCommand()
  const held = useOptimistic<QuietHours>({ quiet: saved }, (_, next) => send('notify/quiet', { quiet: next }), sameQuiet)
  const heldPreview = useOptimistic<NotifyPreview>({ preview: savedPreview }, (_, next) => send('notify/preview', { preview: next }))
  const zoneId = useId()
  const previewId = useId()
  const quiet = held.shown('quiet', saved)
  const preview = heldPreview.shown('preview', savedPreview)
  // Quiet hours are kept with a zone: the page always writes one, the browser's while none is set.
  const zone = quiet.zone ?? browserZone()
  const change = (patch: Partial<QuietHours>) => held.set('quiet', { ...quiet, zone, ...patch })
  const off = !quiet.on
  const zones = useMemo(() => [...new Set([zone, ...Intl.supportedValuesOf('timeZone')])].sort((a, b) => a.localeCompare(b)), [zone])
  return (
    <Section title={text.quiet}>
      <SwitchField className="settings__field" label={text.quietOn} hint={text.quietHint} checked={quiet.on} busy={held.busy('quiet')} onChange={(on) => change({ on })} />
      <div className="settings__nested">
        <div className="settings__row">
          <TimeField label={text.from} value={quiet.from} disabled={off} onChange={(from) => change({ from })} />
          <TimeField label={text.to} value={quiet.to} disabled={off} onChange={(to) => change({ to })} />
        </div>
        <Field
          className="settings__field"
          label={text.zone}
          hint={text.zoneHint}
          htmlFor={zoneId}
          control={
            <Select
              id={zoneId}
              className="settings__text notify__zone"
              value={zone}
              disabled={off}
              options={zones.map((each) => ({ value: each, label: each === zone ? text.zoneNow(zoneName(each), localTime(each, new Date())) : zoneName(each), keywords: each }))}
              search={{ placeholder: text.zoneSearch, none: text.zoneNone }}
              onChange={(next) => change({ zone: next })}
            />
          }
        />
        <SwitchField className="settings__field" label={text.urgent} hint={text.urgentHint} checked={quiet.urgent} disabled={off} busy={held.busy('quiet')} onChange={(urgent) => change({ urgent })} />
      </div>
      <SectionLabel>{text.text}</SectionLabel>
      <Field
        className="settings__field"
        label={text.preview}
        hint={text.previewHint}
        htmlFor={previewId}
        width="select"
        control={
          <Select
            id={previewId}
            className="settings__text"
            value={preview}
            options={NOTIFY_PREVIEWS.map((each) => ({ value: each, label: text.previews[each] }))}
            onChange={(next) => heldPreview.set('preview', next as NotifyPreview)}
          />
        }
      />
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </Section>
  )
}

/** How many days before its end a limit reset is told of and turns blue on the accounts page (BTN-981). */
function Resets({ days: saved }: { days: number }) {
  const text = notifyTexts()
  const { send, failure } = useCommand()
  const held = useOptimistic<number>({ days: saved }, (_, next) => send('notify/resets', { days: next }))
  const id = useId()
  const days = held.shown('days', saved)
  const [typed, setTyped] = useState(String(days))
  useEffect(() => setTyped(String(days)), [days])
  const valid = /^\d+$/.test(typed) && isResetDays(Number(typed))
  const leave = () => {
    if (valid && Number(typed) !== days) held.set('days', Number(typed))
    else setTyped(String(days))
  }
  return (
    <Section title={text.resets}>
      <Field
        className="settings__field"
        label={text.resetDays}
        hint={text.resetDaysHint}
        htmlFor={id}
        width="number"
        control={
          <input
            id={id}
            className="settings__text settings__number"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={typed}
            aria-invalid={!valid}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={leave}
            onKeyDown={(event) => {
              if (event.key === 'Enter') leave()
            }}
          />
        }
      />
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </Section>
  )
}

/** `HH:MM`, sent once it is a whole time and the field is left; anything else goes back to the kept one. */
function TimeField({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const id = useId()
  const [typed, setTyped] = useState(value)
  useEffect(() => setTyped(value), [value])
  const leave = () => {
    if (TIME.test(typed) && typed !== value) onChange(typed)
    else setTyped(value)
  }
  return (
    <div className="settings__field">
      <FieldHead label={label} htmlFor={id} />
      <input
        id={id}
        className="settings__text settings__number"
        inputMode="numeric"
        autoComplete="off"
        maxLength={5}
        placeholder="23:00"
        value={typed}
        disabled={disabled}
        aria-invalid={!TIME.test(typed)}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') leave()
        }}
      />
    </div>
  )
}
