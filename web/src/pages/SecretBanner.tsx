import { useId, useState } from 'react'
import type { SecretRequestCard } from '../../../src/secret-requests/requests.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { secretInput } from '../ui/secret.js'
import { Tipped } from '../ui/Tipped.js'
import { HelpTip, Switch } from './settingsParts.js'
import './permission.css'
import './secretBanner.css'

/**
 * A secret the session waits for, over the chat's field (BTN-2075): its name, what for and why, a field the browser never
 * offers to save, "Keep for the project", Decline and Give. A request of several secrets (BTN-2155) is one card with a field
 * for each; a field the session marked as no secret to hide shows what is typed. The values go only to the service; the
 * session learns which were given, never a value. A request to replace the project's secret starts with the switch on.
 */
export function SecretBanner({ card }: { card: SecretRequestCard }) {
  const { send, sending, failure } = useCommand()
  const [values, setValues] = useState<Record<string, string>>({})
  const [forProject, setForProject] = useState(card.forProject === true)
  const idBase = useId()
  const keepId = `${idBase}-keep`
  const words = t.session.chat.secret
  const names = card.fields.map((field) => field.name)
  const title = names.length === 1 ? words.title(names[0]!) : words.titleMany(names.join(', '))
  const filled = names.some((name) => (values[name] ?? '') !== '')
  const give = async () => {
    if (await send('secret/give', { id: card.id, values, forProject })) setValues({})
  }
  return (
    // No <form>: a sent form is what makes a browser offer to save a password field (BTN-633).
    <div className={`permission secret-ask${sending ? ' permission--off' : ''}`} role="group" aria-label={title}>
      <div className="permission__head">{title}</div>
      <dl className="secret-ask__facts">
        {card.service !== '' && (
          <>
            <dt>{words.service}</dt>
            <dd>{card.service}</dd>
          </>
        )}
        {card.why !== '' && (
          <>
            <dt>{words.why}</dt>
            <dd>{card.why}</dd>
          </>
        )}
      </dl>
      {card.fields.map((field, index) => {
        const fieldId = `${idBase}-${field.name}`
        return (
          <div className="secret-ask__value" key={field.name}>
            <span className="secret-ask__label">
              <label htmlFor={fieldId}>{field.label ?? (card.fields.length > 1 ? field.name : words.value)}</label>
              {index === 0 && <HelpTip text={words.valueTip} />}
            </span>
            <input
              id={fieldId}
              className="secret-ask__field"
              {...secretInput(field.mask)}
              {...(field.mask ? {} : { autoComplete: 'off', spellCheck: false })}
              value={values[field.name] ?? ''}
              disabled={sending}
              onChange={(event) => setValues((now) => ({ ...now, [field.name]: event.target.value }))}
              onKeyDown={(event) => {
                // The banner may stand inside the chat's form: Enter never sends the chat's message.
                if (event.key !== 'Enter') return
                event.preventDefault()
                if (filled) void give()
              }}
            />
          </div>
        )
      })}
      {failure !== null && <div className="secret-ask__error" role="alert">{say(failure)}</div>}
      <div className="permission__actions secret-ask__actions">
        <span className="secret-ask__keep">
          <Switch id={keepId} checked={forProject} onChange={setForProject} />
          <label htmlFor={keepId}>{words.keep}</label>
          <HelpTip text={words.keepTip} />
        </span>
        <Tipped inline tip={words.declineTip}>
          <button type="button" className="button" disabled={sending} onClick={() => void send('secret/decline', { id: card.id })}>
            {words.decline}
          </button>
        </Tipped>
        <button type="button" className="button button--primary" disabled={sending || !filled} onClick={() => void give()}>
          {words.give}
        </button>
      </div>
    </div>
  )
}
