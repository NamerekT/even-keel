import { useEffect, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { LaunchDraftCheck, ModelRoute } from '../../../src/sessions/model-view.js'
import { freeName, MAX_PROFILE_NAME, sameProfile, type ProfileFields, type RunProfile } from '../../../src/sessions/profiles.js'
import { offeredProviders } from '../accounts.js'
import { sayAtField, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { Select } from '../ui/Select.js'
import { TokensInput } from '../ui/TokensInput.js'
import { Modal } from './ComponentDialogs.js'
import { draftOf, fieldOfNotice, fieldsOf, type ProfileDraft, type ProfileField } from './profileDraft.js'
import { ModelField, ProfileRoutes, useModelRows } from './ProfileModel.js'
import { effortOptions, inFieldWords, modelOffers, offerOf } from './modelOffers.js'
import { Field } from './settingsParts.js'
import './componentList.css'
import './launch.css'

/**
 * What the window edits: a new profile, one there is, or the fields a task keeps for itself, with no name. `agent` — the
 * one whose name a picked model gets where it has the model: the account in use is its.
 */
export type ProfileTarget =
  | { kind: 'new'; name: string; fields: ProfileFields; agent?: string }
  | { kind: 'edit'; profile: RunProfile }
  | { kind: 'own'; fields: ProfileFields }

interface Props {
  target: ProfileTarget
  /** The profile as it was saved and where it runs; not called for `own`. */
  onSaved?: (profile: RunProfile, routes: ModelRoute[]) => void
  onOwn?: (fields: ProfileFields, routes: ModelRoute[]) => void
  onClose: () => void
}

const CHECK_MS = 300
const UNJUDGED: LaunchDraftCheck = { problem: null, warning: null, routes: [] }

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
  const [judged, setJudged] = useState<LaunchDraftCheck>(UNJUDGED)
  const models = useModelRows()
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
      read<LaunchDraftCheck>('launch/check', body).then(
        (answer) => live && setJudged(answer),
        () => {},
      )
    // The routes of the profile just opened come at once: only typing is waited out.
    }, judged === UNJUDGED ? 0 : CHECK_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // The routes are told by the models read so far: the list's answer is the moment there are more.
  }, [asked, models])

  const edit = (change: Partial<ProfileDraft>) => {
    // The last answer was about another draft: an error must not outlive the edit that mends it.
    setJudged((previous) => ({ ...UNJUDGED, routes: previous.routes }))
    setDraft((previous) => ({ ...previous, ...change }))
  }
  const agents = offeredProviders(state?.account ?? null, draft.provider === '' ? [] : [draft.provider])

  const agent = (target.kind === 'new' ? target.agent : undefined) ?? before.provider ?? ''
  const offers = modelOffers(models?.rows ?? [], agents)
  const efforts = effortOptions(offerOf(offers, draft), draft)

  const windowProblem: Notice | null = fields === undefined ? { code: 'profile.window', params: { value: draft.window } } : null
  const problem = windowProblem ?? judged.problem
  const placed = problem === null ? null : fieldOfNotice(problem)
  const said = (notice: Notice) => sayAtField(inFieldWords(notice, offers, draft))
  const line = (field: ProfileField): StripLine | null => {
    if (placed === field) return { tone: 'error', text: said(problem!) }
    return judged.warning !== null && fieldOfNotice(judged.warning) === field ? { tone: 'warn', text: said(judged.warning) } : null
  }
  const changed = target.kind === 'new' || fields === undefined || !sameProfile(fields, before) || (target.kind === 'edit' && draft.name.trim() !== target.profile.name)
  const ready = !busy && changed && fields !== undefined && problem === null && (own || named)

  const save = async () => {
    if (!ready || fields === undefined) return
    setBusy(true)
    try {
      if (own) {
        const answer = await query<LaunchDraftCheck>('launch/check', body!)
        if (answer.problem === null) return onOwn?.(fields, answer.routes)
        setJudged(answer)
      } else {
        const saved = await query<{ id: string }>('launch/save', body!)
        // The routes shown may be a keystroke behind; the profile is saved, so a check that fails leaves them.
        const { routes } = await query<LaunchDraftCheck>('launch/check', { ...body!, id: saved.id }).catch(() => judged)
        return onSaved?.({ id: saved.id, name: draft.name.trim(), ...fields }, routes)
      }
    } catch (reason) {
      setJudged({ ...judged, problem: noticeOf(reason), warning: null })
    }
    setBusy(false)
  }

  const text = t.launch.editor
  return (
    <Modal
      title={own ? text.ownTitle : target.kind === 'edit' ? text.title(target.profile.name) : text.newTitle}
      className="profile-dialog"
      onClose={onClose}
      onSubmit={() => void whilePressed(save)}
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
            <ModelField
              id="profile-model"
              draft={draft}
              offers={offers}
              known={{ agents, open: models?.open ?? [], agent }}
              loading={models === null}
              invalid={placed === 'model'}
              disabled={busy}
              onChange={edit}
            />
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
      {fields !== undefined && <ProfileRoutes routes={judged.routes} accounts={state?.account.accounts ?? []} fields={fields} />}
    </Modal>
  )
}
