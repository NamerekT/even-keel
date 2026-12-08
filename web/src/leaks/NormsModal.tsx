import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { DEFAULT_LEAK_NORMS, isLeakNorm, LEAK_NORM_KEYS, LEAK_NORM_LIMITS, type LeakNormKey } from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { projectLabel } from '../state.js'
import { Field, fieldId } from '../pages/settingsParts.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band } from '../ui/blocks.js'
import { TokensInput } from '../ui/TokensInput.js'
import { normChanges, normOf, isTokenNorm, type NormLine } from './norms.js'
import { normText } from './findings.js'
import '../pages/settings.css'
import '../tools/addPackage.css'

const limitText = (key: LeakNormKey, value: number) => (isTokenNorm(key) ? formatTokens(value) : String(value))

/** The project's Leaks norms (BTN-2029): each the shared one or its own, `focus` — the line "Change the norm" came for. */
export function NormsModal({ project, focus, onClose }: { project: string; focus?: LeakNormKey; onClose: () => void }) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const shared = state?.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  const own = state?.config.projects[project]?.ownLeaks ?? {}
  const [lines, setLines] = useState<Record<LeakNormKey, NormLine>>(
    () => Object.fromEntries(LEAK_NORM_KEYS.map((key) => [key, { own: own[key] !== undefined, text: String(own[key] ?? shared[key]) }])) as Record<LeakNormKey, NormLine>,
  )
  const changes = normChanges(lines, own)

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    if (focus !== undefined) document.getElementById(fieldId(`leaks.${focus}`))?.focus()
  }, [])

  const edit = (key: LeakNormKey, line: NormLine) => setLines((now) => ({ ...now, [key]: line }))
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (changes === undefined) return
    if (Object.keys(changes).length === 0 || (await send('leaks/norms', { project, values: changes }))) onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="add-package leaks-norms"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <form className="add-package__frame" onSubmit={(event) => void save(event)}>
        <header className="leaks-advice__head">
          <h2 id={heading} className="add-package__title">
            {t.leaks.normsModal.title(projectLabel(state, project))}
          </h2>
          <p className="leaks-advice__subtitle">{t.leaks.normsModal.lead}</p>
        </header>
        <div className="add-package__body">
          {LEAK_NORM_KEYS.map((key) => {
            const line = lines[key]
            const id = fieldId(`leaks.${key}`)
            const value = normOf(key, line.text)
            const invalid = line.own && (value === undefined || !isLeakNorm(key, value))
            const { min, max } = LEAK_NORM_LIMITS[key]
            const typed = (text: string) => edit(key, { own: true, text })
            return (
              <Field
                key={key}
                className="leaks-norms__field"
                width={isTokenNorm(key) ? 'tokens' : 'number'}
                label={t.leaks.normLabels[key]}
                hint={`${t.leaks.normHints[key]} ${t.leaks.normsModal.range(limitText(key, min), limitText(key, max))}`}
                htmlFor={id}
                inherit={{ own: line.own, shared: normText(key, shared[key]), onReset: () => edit(key, { own: false, text: String(shared[key]) }) }}
                control={
                  isTokenNorm(key) ? (
                    <TokensInput id={id} value={line.text} invalid={invalid} onChange={typed} />
                  ) : (
                    <input
                      id={id}
                      className="settings__text settings__number"
                      inputMode="decimal"
                      autoComplete="off"
                      value={line.text}
                      aria-invalid={invalid}
                      onChange={(event) => typed(event.target.value)}
                    />
                  )
                }
              />
            )
          })}
          {failure !== null && <Band tone="error">{say(failure)}</Band>}
        </div>
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose}>
            {t.leaks.normsModal.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={changes === undefined || sending}>
            {t.leaks.normsModal.save}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
