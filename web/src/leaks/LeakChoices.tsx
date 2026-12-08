import { POSTPONE_DAYS, type LeakChoice } from '../../../src/stats/leaks.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { formatDay, localDay } from '../stats/period.js'
import { Band } from '../ui/blocks.js'
import './leaks.css'

const DAY_MS = 24 * 60 * 60 * 1000

const dayOf = (ms: number) => formatDay(localDay(new Date(ms)), false)

/**
 * The project's postponed and kept items of the Leaks page (BTN-2032), each with "Return": judged as usual again.
 * Items turned off are not here: they come back with their package or out of the hidden skills.
 */
export function LeakChoices({ project, choices }: { project: string; choices: readonly LeakChoice[] }) {
  const { send, sending, failure } = useCommand()
  const shown = choices.filter((choice) => choice.choice !== 'off')
  if (shown.length === 0) return null
  const { choices: text } = t.leaks
  return (
    <>
      <ul className="leak-choices">
        {shown.map((choice) => (
          <li key={`${choice.kind}\n${choice.name}`} className="leak-choices__row">
            <span className="leak-choices__name">
              <strong>{choice.name}</strong>
              <span className="tag">{t.leaks.unused.kinds[choice.kind]}</span>
            </span>
            <span className="leak-choices__state">
              {choice.choice === 'postpone' ? text.postponed(dayOf(Date.parse(choice.at) + POSTPONE_DAYS * DAY_MS)) : text.kept(dayOf(Date.parse(choice.at)))}
            </span>
            <button
              type="button"
              className="button"
              disabled={sending}
              onClick={() => void send('leaks/return', { project, kind: choice.kind, name: choice.name })}
            >
              {text.back}
            </button>
          </li>
        ))}
      </ul>
      {failure !== null && <Band tone="error">{say(failure)}</Band>}
    </>
  )
}
