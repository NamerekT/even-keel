import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { FORCEABLE, type CheckTrouble, type DictationAnswer } from '../../../src/dictation/modes.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { formatTenths } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { useCommand } from '../live/useCommand.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { secretInput } from '../ui/secret.js'
import { SuggestField } from '../ui/SuggestField.js'
import {
  afterSave,
  browserOnly,
  cleanOf,
  draftOf,
  formOf,
  incomplete,
  keptKey,
  keyState,
  KEY_VARIABLE,
  modelsRequest,
  MODE_VARIABLE,
  pickMode,
  roleOf,
  savedOf,
  troubleAt,
  VARIABLES,
  type CardId,
  type CardMode,
  type Edits,
  type FieldId,
  type Saved,
  type SavedCard,
} from './dictationForm.js'
import { Field, fieldId, Section } from './settingsParts.js'
import { openTab, SHARED_SCOPE } from './settingsStore.js'
import '../stats/overview.css'
import './dictationSettings.css'

const MODES: Record<CardId, readonly CardMode[]> = { live: ['google', 'off'], recording: ['classifier', 'own', 'off'] }
const FIELDS: Record<CardMode, readonly FieldId[]> = { google: ['key'], classifier: ['model'], own: ['url', 'key', 'model'], off: [] }
const EXAMPLES = { url: 'https://api.openai.com/v1', model: 'whisper-1' }
/** As many models as the list draws at once; the rest is found by typing. */
const LISTED = 200
/** What is wrong with the classifier's own address or key, and so is put right in Stats. */
const IN_STATS: readonly CheckTrouble[] = ['key', 'silent', 'address']

/** Settings → Dictation (BTN-2379): who hears the chat microphone, live and after the stop. `docs/web/session-panel/dictation.md`. */
export function DictationSettings({ state }: { state: EvenKeelState }) {
  const saved = savedOf(state.secrets.variables)
  return (
    <>
      <DictationCard id="live" state={state} all={saved} />
      <DictationCard id="recording" state={state} all={saved} />
      <p className="dictation-settings__browser">{browserOnly(saved) ? t.dictation.browserOnly : t.dictation.browserAfter}</p>
    </>
  )
}

/** One card: what is picked is tried with a real phrase and written only when words come back. */
function DictationCard({ id, state, all }: { id: CardId; state: EvenKeelState; all: Saved }) {
  const { query } = useLive()
  const drop = useCommand()
  const [edits, setEdits] = useState<Edits>({})
  const [result, setResult] = useState<DictationAnswer | null>(null)
  const [failure, setFailure] = useState<Notice | null>(null)
  const [checking, setChecking] = useState(false)
  const [saved, land] = useSaved(all[id])
  const draft = draftOf(saved, edits)
  const { mode } = draft
  const clean = cleanOf(saved, edits)
  const models = useServerModels(saved, edits)
  const busy = checking || drop.sending
  const text = t.dictation[id]
  const outer = (name: string) => state.secrets.variables.find((each) => each.name === name)?.outer === true
  const modeOuter = outer(MODE_VARIABLE[id])
  const role = roleOf(id, all)
  const place = (field: FieldId) => fieldId(`dictation-${id}-${field}`)

  const change = (next: Edits) => {
    setEdits(next)
    setResult(null)
    setFailure(null)
  }

  const apply = (force: boolean) =>
    whilePressed(async () => {
      setChecking(true)
      setResult(null)
      setFailure(null)
      const landing = land(afterSave(saved, edits))
      try {
        const answer = await query<DictationAnswer>('dictation/setup', { ...formOf(id, saved, edits, force) })
        setResult(answer)
        if (answer.ok) {
          landing()
          setEdits({})
        }
      } catch (reason) {
        setFailure(noticeOf(reason))
      } finally {
        setChecking(false)
      }
    })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !incomplete(saved, edits)) void apply(false)
  }

  const why = result !== null && !result.ok ? result.why : null
  const unready = mode === 'classifier' && !saved.classifierReady

  const lineOf = (field: FieldId): StripLine | null => {
    if (mode === 'off') return null
    if (why !== null) {
      if (troubleAt(mode, why) !== field) return null
      return { tone: 'error', text: why === 'key' && clean && mode !== 'classifier' ? t.dictation.savedKey : t.dictation.troubles[mode][why] }
    }
    if (unready) return { tone: 'warn', text: t.dictation.noClassifier }
    const last = FIELDS[mode].at(-1) === field
    return last && result?.ok === true && result.ms !== undefined ? { tone: 'ok', text: text.works(formatTenths(Math.max(100, result.ms) / 1000)) } : null
  }

  const actionsOf = (field: FieldId): ReactNode => {
    const here = why !== null && mode !== 'off' && troubleAt(mode, why) === field
    const force = here && !clean && FORCEABLE.includes(why)
    const stats = mode === 'classifier' && (unready || (here && IN_STATS.includes(why)))
    if (!force && !stats) return null
    return (
      <div className="settings__line-extra">
        {stats && (
          <button type="button" className="button button--small" onClick={() => openTab(SHARED_SCOPE, 'stats')}>
            {t.dictation.openStats}
          </button>
        )}
        {force && (
          <button type="button" className="button button--small" disabled={busy} onClick={() => void apply(true)}>
            {t.dictation.force}
          </button>
        )}
      </div>
    )
  }

  const inputOf = (field: FieldId, line: StripLine | null, disabled: boolean): ReactNode => {
    const shared = {
      id: place(field),
      className: 'settings__text settings__text--mono',
      value: draft[field],
      disabled,
    }
    if (field === 'model')
      return (
        <SuggestField
          {...shared}
          mono
          options={models.list}
          loading={models.reading}
          limit={LISTED}
          saving={busy}
          invalid={line?.tone === 'error'}
          placeholder={mode === 'classifier' ? t.dictation.modelDefault : EXAMPLES.model}
          onChange={(value) => change({ ...edits, model: value })}
        />
      )
    return (
      <input
        {...shared}
        {...secretInput(field === 'key')}
        readOnly={busy}
        placeholder={field === 'key' ? t.dictation.keyBlank[keyState(saved, edits)] : EXAMPLES.url}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={line?.tone === 'error' || undefined}
        onChange={(event) => change({ ...edits, [field]: event.target.value })}
      />
    )
  }

  const { label, hint } = fieldTexts(mode)
  const kept = keptKey(saved, edits)

  return (
    <Section title={text.title} hint={text.hint} aside={role === null ? undefined : <span className="tag">{t.dictation.roles[role]}</span>}>
      <form
        className="settings__fields"
        onSubmit={submit}
        onFocus={(event) => {
          if ((event.target as Element).id === place('model')) models.ask()
        }}
      >
        <Field
          className="settings__field"
          label={t.dictation.who}
          hint={[mode === 'off' ? '' : t.dictation.modeHints[mode], modeOuter ? `${t.secrets.variable(MODE_VARIABLE[id])} ${t.secrets.outerHint}` : ''].filter((part) => part !== '').join(' ') || undefined}
          width="fit"
          control={
            <div className="segmented dictation-settings__modes" role="group" aria-label={t.dictation.who}>
              {MODES[id].map((each) => (
                <button
                  key={each}
                  type="button"
                  className={each === mode ? 'segmented__item segmented__item--on' : 'segmented__item'}
                  aria-pressed={each === mode}
                  aria-disabled={modeOuter || busy || undefined}
                  onClick={() => !modeOuter && !busy && change(pickMode(saved, edits, each))}
                >
                  {t.dictation.modes[each]}
                </button>
              ))}
            </div>
          }
        />
        {mode === 'off' ? (
          <div className="dictation-settings__kept">
            <p className="dictation-settings__off">{kept.kept ? `${text.off} ${text.kept}` : text.off}</p>
            {kept.removable && !outer(KEY_VARIABLE[id]) && (
              <button type="button" className="button button--small" disabled={busy} onClick={() => void drop.send('secrets/remove', { name: KEY_VARIABLE[id] })}>
                {t.dictation.dropKey}
              </button>
            )}
          </div>
        ) : (
          FIELDS[mode].map((field) => {
            const name = VARIABLES[mode][field]!
            const fixed = outer(name)
            const line = lineOf(field)
            return (
              <Field
                key={`${mode}-${field}`}
                className="settings__field"
                label={label[field]}
                hint={[hint[field], t.secrets.variable(name), fixed ? t.secrets.outerHint : ''].filter((part) => part !== '').join(' ')}
                htmlFor={place(field)}
                control={
                  <FieldStrip line={line} fold wide>
                    {inputOf(field, line, fixed)}
                  </FieldStrip>
                }
              >
                {actionsOf(field)}
              </Field>
            )
          })
        )}
        {(failure ?? drop.failure) !== null && (
          <p className="notice notice--error" role="alert">
            {say((failure ?? drop.failure)!)}
          </p>
        )}
        {!(clean && mode === 'off') && (
          <div className="settings__line-extra">
            {!clean && (
              <button type="button" className="button" disabled={busy} onClick={() => change({})}>
                {t.dictation.cancel}
              </button>
            )}
            <button type="submit" className={clean ? 'button' : 'button button--primary'} disabled={busy || incomplete(saved, edits)}>
              {mode === 'off' ? t.dictation.save : clean ? t.dictation.check : t.dictation.checkSave}
            </button>
          </div>
        )}
      </form>
    </Section>
  )
}

function fieldTexts(mode: CardMode): { label: Record<FieldId, string>; hint: Record<FieldId, string> } {
  return {
    label: { url: t.dictation.address, key: t.dictation.key, model: t.dictation.model },
    hint: {
      url: t.dictation.addressHint,
      key: mode === 'google' ? t.dictation.googleKeyHint : t.dictation.keyHint,
      model: mode === 'classifier' ? t.dictation.modelClassifierHint : t.dictation.modelHint,
    },
  }
}

/**
 * The saved card, and after a save the one just written until the state that has it comes: without it the fields would
 * go back to the old values for a moment. `land` is taken before the save, its call says that the save passed.
 */
function useSaved(card: SavedCard): [SavedCard, (next: SavedCard) => () => void] {
  const now = JSON.stringify(card)
  const [landed, setLanded] = useState<{ from: string; card: SavedCard } | null>(null)
  useEffect(() => {
    if (landed !== null && landed.from !== now) setLanded(null)
  }, [landed, now])
  return [landed !== null && landed.from === now ? landed.card : card, (next) => () => setLanded({ from: now, card: next })]
}

/** The models of the server in the fields, asked for when the model field takes the focus; an empty answer is asked again. */
function useServerModels(saved: SavedCard, edits: Edits): { list: string[]; reading: boolean; ask: () => void } {
  const { read } = useLive()
  const [found, setFound] = useState<Record<string, string[] | 'reading'>>({})
  const request = modelsRequest(saved, edits)
  const key = request === null ? '' : JSON.stringify([request, saved.url])
  const models = found[key]
  const ask = () => {
    if (request === null || models === 'reading' || (models !== undefined && models.length > 0)) return
    const settle = (list: string[]) => setFound((previous) => ({ ...previous, [key]: list }))
    setFound((previous) => ({ ...previous, [key]: 'reading' }))
    read<{ models: string[] }>('dictation/models', { ...request }).then((answer) => settle(answer.models), () => settle([]))
  }
  return { list: Array.isArray(models) ? models : [], reading: models === 'reading', ask }
}
