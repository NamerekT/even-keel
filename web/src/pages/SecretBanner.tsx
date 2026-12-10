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
 * offers to save, "Keep for the project", Decline and Give. The value goes only to the service; the session learns that
 * it was given, never the value.
 */
export function SecretBanner({ card }: { card: SecretRequestCard }) {
  const { send, sending, failure } = useCommand()
  const [value, setValue] = useState('')
  const [forProject, setForProject] = useState(false)
  const fieldId = useId()
  const keepId = useId()
  const words = t.session.chat.secret
  const give = async () => {
    if (await send('secret/give', { id: card.id, value, forProject })) setValue('')
  }
  return (
    // No <form>: a sent form is what makes a browser offer to save a password field (BTN-633).
    <div className={`permission secret-ask${sending ? ' permission--off' : ''}`} role="group" aria-label={words.title(card.name)}>
      <div className="permission__head">{words.title(card.name)}</div>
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
      <div className="secret-ask__value">
        <span className="secret-ask__label">
          <label htmlFor={fieldId}>{words.value}</label>
          <HelpTip text={words.valueTip} />
        </span>
        <input
          id={fieldId}
          className="secret-ask__field"
          {...secretInput()}
          value={value}
          disabled={sending}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            // The banner may stand inside the chat's form: Enter never sends the chat's message.
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (value !== '') void give()
          }}
        />
      </div>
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
        <button type="button" className="button button--primary" disabled={sending || value === ''} onClick={() => void give()}>
          {words.give}
        </button>
      </div>
    </div>
  )
}
