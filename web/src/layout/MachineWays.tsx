import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { Way } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import { t } from '../i18n/index.js'
import { HelpTip } from '../pages/settingsParts.js'
import { CheckIcon } from '../ui/icons.js'
import { wayIcon, wayText } from './wayCards.js'
import './machineAccounts.css'

interface Props {
  agent: Provider
  /** The agent's ways on the machine (`machineWays`), the first picked. */
  ways: Way[]
  busy: boolean
  /** The sign-in's refusal, sent by the window. */
  failure: string | null
  back: () => void
  /** A sign-in through the machine's CLI, or a folder placed at once (`machines/login` with the way's method). */
  onSign: (method: string | undefined) => void
  /** A key or a token: the machine's key form follows. */
  onKey: () => void
}

/**
 * How an OpenCode or Copilot account signs in on a machine elsewhere (BTN-1984): the hub's cards of the agent's ways
 * that work there, and the picked one's action.
 */
export function MachineWays({ agent, ways, busy, failure, back, onSign, onKey }: Props) {
  const group = useId()
  const [way, setWay] = useState<Way>(ways[0]!)
  const text = wayText(agent, way)
  const key = way.kind === 'key'
  const help = [key ? '' : text.next, text.rule].filter((line) => line !== '').join(' ')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (key) onKey()
    else onSign(way.method)
  }
  // Enter on a picked card does the step's action, as on the hub.
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }

  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">
        <fieldset className="add-package__field">
          <legend className="add-package__label add-package__legend">
            <span className="add-package__label-row">
              {t.addAccount.ways}
              {help !== '' && <HelpTip text={help} align="start" />}
            </span>
          </legend>
          <div className="account-add__ways">
            {ways.map((each) => {
              const card = wayText(agent, each)
              return (
                <label key={each.id} className="account-add__way">
                  <input type="radio" name={group} value={each.id} checked={each.id === way.id} onChange={() => setWay(each)} />
                  <span className="account-add__way-icon">{wayIcon(agent, each)}</span>
                  <span className="account-add__way-title">
                    {card.title}
                    <HelpTip text={card.tip} align="start" />
                  </span>
                  <span className="account-add__way-check">
                    <CheckIcon />
                  </span>
                  <span className="account-add__way-gets">{card.gets}</span>
                </label>
              )
            })}
          </div>
        </fieldset>
      </div>
      {failure !== null && <p role="alert" className="notice notice--error add-package__failure">{failure}</p>}
      <footer className="add-package__foot">
        <button type="button" className="button machine-ways__back" disabled={busy} onClick={back}>
          ← {t.account.back}
        </button>
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary" disabled={busy}>
          {key ? t.addAccount.place.next : text.action}
        </button>
      </footer>
    </form>
  )
}
