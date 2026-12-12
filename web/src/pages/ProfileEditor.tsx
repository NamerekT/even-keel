import { useEffect, useState } from 'react'
import { PROVIDERS } from '../../../src/agent/providers.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { freeName, MAX_PROFILE_NAME, sameProfile, type ProfileFields, type RunProfile } from '../../../src/sessions/profiles.js'
import { offeredProviders } from '../accounts.js'
import { sayAtField, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { AgentIcon } from '../layout/accountParts.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { Select } from '../ui/Select.js'
import { SuggestField } from '../ui/SuggestField.js'
import { TokensInput } from '../ui/TokensInput.js'
import { Modal } from './ComponentDialogs.js'
import { draftOf, effortsFor, fieldOfNotice, fieldsOf, withAgent, type ProfileDraft, type ProfileField } from './profileDraft.js'
import { Field } from './settingsParts.js'
import { providerName } from './settingsRun.js'
import { modelsReading, useModelCatalog } from './useModels.js'
import './componentList.css'
import './launch.css'

/** What the window edits: a new profile, one there is, or the fields a task keeps for itself, with no name. */
export type ProfileTarget =
  | { kind: 'new'; name: string; fields: ProfileFields }
  | { kind: 'edit'; profile: RunProfile }
  | { kind: 'own'; fields: ProfileFields }

interface Props {
  target: ProfileTarget
  /** The profile as it was saved; not called for `own`. */
  onSaved?: (profile: RunProfile) => void
  onOwn?: (fields: ProfileFields) => void
  onClose: () => void
}

const CHECK_MS = 300

const fieldsOfTarget = (target: ProfileTarget): ProfileFields => (target.kind === 'edit' ? target.profile : target.fields)

/**
 * The launch profile's window (BTN-2104). The service judges the draft as it is typed (`launch/check`), the same check
 * its save goes through, and the answer stands under the field it is about.
 */
export function ProfileEditor({ target, onSaved, onOwn, onClose }: Props) {
  const { state, query, read } = useLive()
  const own = target.kind === 'own'
  const before = fieldsOfTarget(target)
  const [draft, setDraft] = useState<ProfileDraft>(() => draftOf(before, target.kind === 'edit' ? target.profile.name : target.kind === 'new' ? target.name : ''))
  const [busy, setBusy] = useState(false)
  const [judged, setJudged] = useState<{ problem: Notice | null; warning: Notice | null }>({ problem: null, warning: null })
  const profiles = state?.config.profiles ?? []
  const id = target.kind === 'edit' ? target.profile.id : undefined
  const fields = fieldsOf(draft)
  const named = draft.name.trim() !== ''
  // What the service checks: an unnamed draft goes under a free name, its own blank one is told by the button alone.
  const body = fields === undefined ? null : { ...fields, name: named && !own ? draft.name.trim() : freeName(profiles, t.launch.ownName), ...(id !== undefined && { id }) }
  const asked = JSON.stringify(body)

  useEffect(() => {
    if (body === null) return
    let live = true
    const timer = setTimeout(() => {
      read<{ problem: Notice | null; warning: Notice | null }>('launch/check', body).then(
        (answer) => live && setJudged(answer),
        () => {},
      )
    }, CHECK_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [asked])

  const edit = (change: Partial<ProfileDraft>) => {
    // The last answer was about another draft: an error must not outlive the edit that mends it.
    setJudged({ problem: null, warning: null })
    setDraft((previous) => ({ ...previous, ...change }))
  }
  const accounts = (state?.account.accounts ?? []).filter((entry) => entry.agent === draft.provider).map((entry) => entry.key)
  const catalog = useModelCatalog(accounts)
  const models = [...new Set(accounts.flatMap((account) => catalog[account]?.models ?? []))]
  const efforts = effortsFor(draft.provider)
  const agents = offeredProviders(state?.account ?? null, draft.provider === '' ? [] : [draft.provider])

  const windowProblem: Notice | null = fields === undefined ? { code: 'profile.window', params: { value: draft.window } } : null
  const problem = windowProblem ?? judged.problem
  const placed = problem === null ? null : fieldOfNotice(problem)
  const line = (field: ProfileField): StripLine | null => {
    if (placed === field) return { tone: 'error', text: sayAtField(problem!) }
    return judged.warning !== null && fieldOfNotice(judged.warning) === field ? { tone: 'warn', text: sayAtField(judged.warning) } : null
  }
  const changed = target.kind === 'new' || fields === undefined || !sameProfile(fields, before) || (target.kind === 'edit' && draft.name.trim() !== target.profile.name)
  const ready = !busy && changed && fields !== undefined && problem === null && (own || named)

  const save = async () => {
    if (!ready || fields === undefined) return
    setBusy(true)
    try {
      if (own) {
        const answer = await query<{ problem: Notice | null; warning: Notice | null }>('launch/check', body!)
        if (answer.problem === null) return onOwn?.(fields)
        setJudged(answer)
      } else {
        const saved = await query<{ id: string }>('launch/save', body!)
        return onSaved?.({ id: saved.id, name: draft.name.trim(), ...fields })
      }
    } catch (reason) {
      setJudged({ problem: noticeOf(reason), warning: null })
    }
    setBusy(false)
  }

  const text = t.launch.editor
  return (
    <Modal
      title={own ? text.ownTitle : target.kind === 'edit' ? text.title(target.profile.name) : text.newTitle}
      className="profile-dialog"
      onClose={onClose}
      onSubmit={() => void save()}
      failure={problem !== null && placed === null ? problem : null}
      busy={busy}
      foot={
        <>
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {text.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={!ready}>
            {text.save}
          </button>
        </>
      }
    >
      {!own && (
        <Field
          className="settings__field"
          label={text.name}
          htmlFor="profile-name"
          control={
            <FieldStrip line={line('name')} fold wide>
              <input
                id="profile-name"
                className="settings__text"
                autoComplete="off"
                autoFocus
                maxLength={MAX_PROFILE_NAME}
                placeholder={text.namePlaceholder}
                value={draft.name}
                disabled={busy}
                aria-invalid={placed === 'name'}
                onChange={(event) => edit({ name: event.target.value })}
              />
            </FieldStrip>
          }
        />
      )}
      <Field
        className="settings__field"
        label={text.model}
        hint={text.modelHint}
        htmlFor="profile-model"
        control={
          <FieldStrip line={line('model')} fold wide>
            <div className="profile-dialog__model">
              <Select
                className="settings__text"
                label={text.agent}
                value={draft.provider}
                options={[
                  { value: '', label: text.anyAgent },
                  ...PROVIDERS.filter((provider) => agents.includes(provider)).map((provider) => ({ value: provider, label: providerName(provider), icon: <AgentIcon agent={provider} /> })),
                ]}
                disabled={busy}
                onChange={(provider) => edit(withAgent(draft, provider))}
              />
              <SuggestField
                id="profile-model"
                className="settings__text settings__text--mono"
                mono
                value={draft.model}
                options={models}
                loading={accounts.some((account) => modelsReading(catalog, account))}
                placeholder={draft.provider === '' ? text.anyAgent : text.modelDefault}
                invalid={placed === 'model'}
                disabled={busy || draft.provider === ''}
                onChange={(model) => edit({ model })}
              />
            </div>
          </FieldStrip>
        }
      />
      {efforts.length > 0 && (
        <Field
          className="settings__field"
          label={text.effort}
          hint={text.effortHint}
          htmlFor="profile-effort"
          width="select"
          control={
            <FieldStrip line={line('effort')} fold wide>
              <Select
                id="profile-effort"
                className="settings__text"
                value={draft.effort}
                options={[{ value: '', label: text.effortNone }, ...efforts.map((effort) => ({ value: effort, label: effort }))]}
                invalid={placed === 'effort'}
                disabled={busy}
                onChange={(effort) => edit({ effort })}
              />
            </FieldStrip>
          }
        />
      )}
      <Field
        className="settings__field profile-dialog__window"
        label={text.window}
        hint={text.windowHint}
        htmlFor="profile-window"
        control={
          <FieldStrip line={line('window')} fold wide>
            <TokensInput id="profile-window" value={draft.window} placeholder={text.windowNone} invalid={placed === 'window'} disabled={busy} onChange={(window) => edit({ window })} />
          </FieldStrip>
        }
      />
      <Field
        className="settings__field"
        label={text.prompt}
        hint={text.promptHint}
        htmlFor="profile-prompt"
        control={
          <FieldStrip line={line('prompt')} fold wide>
            <textarea
              id="profile-prompt"
              className="settings__text profile-dialog__prompt"
              rows={4}
              placeholder={text.promptPlaceholder}
              value={draft.prompt}
              disabled={busy}
              aria-invalid={placed === 'prompt'}
              onChange={(event) => edit({ prompt: event.target.value })}
            />
          </FieldStrip>
        }
      />
    </Modal>
  )
}
