import { useEffect, useState, type FormEvent } from 'react'
import { guideUrl } from '../../../src/docs-site.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { BlockedNotice, BlockedStateDb, StateDbFields, StateDbForm } from '../../../src/storage/move-model.js'
import { formatSecondTime } from '../format.js'
import { say, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import { useCommand } from '../live/useCommand.js'
import { secretInput } from '../ui/secret.js'
import { blockedStorage } from './blockedStorage.js'
import { Section } from './settingsParts.js'
import './accounts.css'
import './tally.css'
import './stateDb.css'

// The "State database" settings (BTN-2163) and the same fields on the page blocked on its Postgres.
// `docs/storage/postgres.md`, "From the page".

type Mode = 'local' | 'server'
const MODES: readonly Mode[] = ['local', 'server']
/** Where the guide says how to go back to the built-in database by hand. */
const BACK_GUIDE = guideUrl('postgres', 'backups-and-going-back')
const FIELDS = ['host', 'port', 'name', 'user', 'password'] as const
type Field = (typeof FIELDS)[number]
const LABELS: Record<Field, () => string> = {
  host: () => t.stateDb.host,
  port: () => t.stateDb.port,
  name: () => t.stateDb.database,
  user: () => t.stateDb.user,
  password: () => t.stateDb.password,
}

/** The form's fields out of `state.secrets`: the page never gets the password, only whether one is set. */
export function stateDbFieldsOf(state: EvenKeelState): StateDbFields {
  const variable = (name: string) => state.secrets.variables.find((each) => each.name === `EVEN_KEEL_DB_${name}`)
  const port = Number(variable('PORT')?.value || 5432)
  return {
    host: variable('HOST')?.value ?? '',
    port: Number.isInteger(port) ? port : 5432,
    name: variable('NAME')?.value ?? '',
    user: variable('USER')?.value || 'even_keel',
    passwordSet: variable('PASSWORD')?.set === true,
  }
}

/** Settings → State database: the built-in database or the user's own Postgres, the one in force pressed. */
export function StateDbSettings({ state }: { state: EvenKeelState }) {
  const current: Mode = state.stateDb ?? 'local'
  const [picked, setPicked] = useState<Mode | null>(null)
  const chosen = picked ?? current
  const { send, sending, failure } = useCommand()
  const submit = async (form: StateDbForm) => {
    if (await send('storage/server', { server: form })) setPicked(null)
  }

  return (
    <Section title={t.stateDb.where} hint={`${t.stateDb.whereHint} ${current === 'local' ? t.stateDb.moveNote : t.stateDb.changeNote}`}>
      <ul className="add-choices tally-modes">
        {MODES.map((mode) => (
          <li key={mode}>
            <button type="button" className="add-choice" aria-pressed={mode === chosen} disabled={sending} onClick={() => setPicked(mode)}>
              <span className="add-choice__title">
                {t.stateDb.modes[mode]} {mode === current && <span className="tag cap-mid">{t.stateDb.current}</span>}
              </span>
              <span className="add-choice__desc">{t.stateDb.modeHints[mode]}</span>
            </button>
          </li>
        ))}
      </ul>
      {chosen === 'server' && (
        <StateDbServerFields
          key={current}
          fields={stateDbFieldsOf(state)}
          action={current === 'local' ? t.stateDb.move : t.stateDb.change}
          busy={sending}
          failure={failure}
          onSubmit={submit}
          onCancel={picked === null ? undefined : () => setPicked(null)}
        />
      )}
      {chosen === 'local' && current === 'server' && (
        <div className="state-db__back">
          <span className="state-db__state">{t.stateDb.backNote}</span>
          <span className="account__actions">
            <button type="button" className="button" onClick={() => setPicked(null)}>
              {t.stateDb.cancel}
            </button>
            <a className="button" href={BACK_GUIDE} target="_blank" rel="noreferrer">
              {t.stateDb.backGuide}
            </a>
          </span>
        </div>
      )}
    </Section>
  )
}

interface ServerProps {
  fields: StateDbFields
  /** The submit button's words. */
  action: string
  busy: boolean
  failure: Notice | null
  onSubmit: (form: StateDbForm) => Promise<void>
  onCancel?: () => void
}

/** The Postgres's fields, prefilled; a password left blank keeps the one set. The warning stands over them: the keys lie there in plain text. */
export function StateDbServerFields({ fields, action, busy, failure, onSubmit, onCancel }: ServerProps) {
  const [values, setValues] = useState<Record<Field, string>>({ host: fields.host, port: String(fields.port), name: fields.name, user: fields.user, password: '' })
  const incomplete = values.host.trim() === '' || values.name.trim() === '' || (values.password === '' && !fields.passwordSet)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void onSubmit({ host: values.host, port: Number(values.port.trim() || 5432), name: values.name, user: values.user, password: values.password })
  }

  return (
    <form className="state-db" onSubmit={submit}>
      <p className="notice notice--warn state-db__warning">{t.stateDb.warning}</p>
      {FIELDS.map((field) => (
        <label key={field} className={`state-db__field state-db__field--${field}`}>
          <span className="state-db__label">{LABELS[field]()}</span>
          <input
            className="account__input"
            {...secretInput(field === 'password')}
            inputMode={field === 'port' ? 'numeric' : undefined}
            value={values[field]}
            placeholder={field === 'port' ? '5432' : field === 'password' && fields.passwordSet ? t.stateDb.passwordKept : undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setValues({ ...values, [field]: event.target.value })}
          />
        </label>
      ))}
      <div className="account__actions state-db__actions">
        {onCancel !== undefined && (
          <button type="button" className="button" disabled={busy} onClick={onCancel}>
            {t.stateDb.cancel}
          </button>
        )}
        <button type="submit" className="button button--primary" disabled={busy || incomplete} aria-busy={busy || undefined}>
          {action}
        </button>
      </div>
      {failure !== null && (
        <p className="notice notice--error state-db__failure" role="alert">
          {say(failure)}
        </p>
      )}
    </form>
  )
}

/** A failed try in a few words: the banner above already gives the reason whole. */
function triedWords(code: Notice['code'], time: string): string {
  if (code === 'storage.serverRefused') return t.stateDb.blockedRefused(time)
  if (code === 'storage.serverUnreachable') return t.stateDb.blockedUnreachable(time)
  return t.stateDb.blockedFailed(time)
}

/**
 * The page blocked on its Postgres (BTN-2163): the same fields under the banner, saved into `.env` with the start tried
 * again at once, and the way back to the folder while its state was never moved out. Nothing — the reason is another.
 */
export function BlockedStateDbForm({ reason }: { reason: BlockedNotice }) {
  const [view, setView] = useState<BlockedStateDb | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Notice | null>(null)
  // The last try's time as the save was pressed: a later one is the outcome of that save (BTN-2854).
  const [saved, setSaved] = useState<{ tried: string | undefined } | null>(null)
  // Another reason may be one the form cannot fix, or take the way back with it. An unanswered read keeps what is shown.
  useEffect(() => {
    void blockedStorage.view().then(setView, () => {})
  }, [reason.code])
  if (view === null) return null

  const change = async (body: Parameters<typeof blockedStorage.change>[0]) => {
    setBusy(true)
    setFailure(null)
    setSaved(null)
    try {
      await whilePressed(() => blockedStorage.change(body))
      setSaved({ tried: reason.tried })
    } catch (error) {
      setFailure(noticeOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="state-db-blocked">
      <Section title={t.stateDb.blockedTitle}>
        <StateDbServerFields fields={view.fields} action={t.stateDb.blockedSave} busy={busy} failure={failure} onSubmit={(server) => change({ mode: 'server', server })} />
        {saved !== null && (reason.tried === undefined || reason.tried === saved.tried ? (
          <p className="notice state-db__outcome state-db__saved" role="status">{t.stateDb.blockedSaved}</p>
        ) : (
          <p className="notice notice--error state-db__outcome" role="alert">{triedWords(reason.code, formatSecondTime(reason.tried))}</p>
        ))}
        {view.back && (
          <div className="state-db__back">
            <span className="state-db__state">{t.stateDb.blockedBackHint}</span>
            <button type="button" className="button" disabled={busy} onClick={() => void change({ mode: 'local' })}>
              {t.stateDb.blockedBack}
            </button>
          </div>
        )}
      </Section>
    </div>
  )
}
