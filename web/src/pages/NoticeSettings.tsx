import { useId } from 'react'
import { NOTICE_KINDS, PROJECT_KINDS, type NoticeKind } from '../../../src/notice/kinds.js'
import { say } from '../i18n/index.js'
import { noticeTexts } from '../i18n/notice-choices.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { Select } from '../ui/Select.js'
import { Field, FieldNote, Row, Section, Switch } from './settingsParts.js'

// `cli.versions` has no banner since BTN-780, only entries of the event log: the config still takes it, the page offers none.
const SHARED_KINDS = (Object.keys(NOTICE_KINDS) as NoticeKind[]).filter((kind) => NOTICE_KINDS[kind] === 'global' && kind !== 'cli.versions')

type Choice = 'shared' | 'on' | 'off'

const choiceOf = (own: boolean | undefined): Choice => (own === undefined ? 'shared' : own ? 'on' : 'off')

/**
 * Settings → Notices (BTN-759): a switch per kind of warning; with `project`, the project's own value of each project
 * kind over Even Keel's. Each change is applied at once, as "Don't show again" on a banner is, and shows at the press
 * (`useOptimistic`, a key per kind).
 */
export function NoticeSettings({ project }: { project?: string }) {
  const { state } = useLive()
  const { send, failure } = useCommand()
  const texts = noticeTexts()
  const shared = state?.config.shared.notices ?? {}
  const own = (project === undefined ? undefined : state?.config.projects[project]?.notices) ?? {}
  const mute = (kind: string, shown: boolean | null, where: string | null) => send('notices/mute', { project: where, kind, shown })
  const sharedOf = (kind: NoticeKind) => shared[kind] ?? true
  const sharedHeld = useOptimistic<boolean>(state === null ? {} : Object.fromEntries(SHARED_KINDS.concat(PROJECT_KINDS).map((kind) => [kind, sharedOf(kind)])), (kind, on) =>
    mute(kind, on, null),
  )
  const ownHeld = useOptimistic<Choice>(state === null || project === undefined ? {} : Object.fromEntries(PROJECT_KINDS.map((kind) => [kind, choiceOf(own[kind])])), (kind, value) =>
    mute(kind, value === 'shared' ? null : value === 'on', project ?? null),
  )
  if (state === null) return null

  if (project !== undefined) {
    return (
      <Section title={texts.title} hint={texts.projectHint}>
        {PROJECT_KINDS.map((kind) => (
          <ProjectKind
            key={kind}
            label={texts.kinds[kind]}
            value={ownHeld.shown(kind, choiceOf(own[kind]))}
            sharedOn={sharedOf(kind)}
            onChange={(value) => ownHeld.set(kind, value)}
          />
        ))}
        <FieldNote error={failure} />
      </Section>
    )
  }

  const switches = (kinds: readonly NoticeKind[]) =>
    kinds.map((kind) => (
      <SharedKind key={kind} label={texts.kinds[kind]} checked={sharedHeld.shown(kind, sharedOf(kind))} busy={sharedHeld.busy(kind)} onChange={(checked) => sharedHeld.set(kind, checked)} />
    ))
  return (
    <>
      <Section title={texts.shared}>
        {switches(SHARED_KINDS)}
      </Section>
      <Section title={texts.projects} hint={texts.projectsHint}>
        {switches(PROJECT_KINDS)}
      </Section>
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </>
  )
}

function SharedKind({ label, checked, busy, onChange }: { label: string; checked: boolean; busy: boolean; onChange: (checked: boolean) => void }) {
  const id = useId()
  return <Row className="settings__field" label={label} htmlFor={id} control={<Switch id={id} checked={checked} busy={busy} onChange={onChange} />} />
}

function ProjectKind({ label, value, sharedOn, onChange }: { label: string; value: Choice; sharedOn: boolean; onChange: (value: Choice) => void }) {
  const id = useId()
  const texts = noticeTexts()
  return (
    <Field
      className="settings__field"
      label={label}
      htmlFor={id}
      width="select"
      control={
        <Select
          id={id}
          className="settings__text"
          value={value}
          options={[
            { value: 'shared', label: texts.asShared(sharedOn) },
            { value: 'on', label: texts.on },
            { value: 'off', label: texts.off },
          ]}
          onChange={(next) => onChange(next as Choice)}
        />
      }
    />
  )
}
