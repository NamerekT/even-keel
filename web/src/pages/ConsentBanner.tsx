import type { ConsentAnswer, ConsentCard } from '../../../src/browser/consents.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Tipped } from '../ui/Tipped.js'
import './permission.css'
import './secretBanner.css'

/**
 * What the session's browser waits for a yes to, over the chat's field (BTN-2209): a site not the project's to open, a
 * button that pays, sends or deletes there, a request that sends, or files given to it (BTN-2211). Only a site may be allowed to the whole project.
 * A kept secret (BTN-2210) is allowed on its address for good or not at all.
 */
export function ConsentBanner({ card }: { card: ConsentCard }) {
  const { send, sending, failure } = useCommand()
  const words = t.session.chat.consent
  const title =
    card.kind === 'secret'
      ? words.secret(card.secret ?? '', card.origin ?? card.site)
      : card.kind === 'open'
        ? words.open(card.site)
        : card.kind === 'send'
          ? words.send(card.site)
          : card.kind === 'file'
            ? words.file(card.files?.length ?? 1, card.site)
            : words.press(card.label, card.site)
  const answer = (said: ConsentAnswer) => void send('consent/answer', { id: card.id, answer: said })
  return (
    <div className={`permission${sending ? ' permission--off' : ''}`} role="group" aria-label={title}>
      <div className="permission__head">{title}</div>
      <dl className="secret-ask__facts">
        {card.files !== undefined && (
          <>
            <dt>{words.files(card.files.length)}</dt>
            <dd>{card.files.join(', ')}</dd>
          </>
        )}
        <dt>{words.address}</dt>
        <dd>{card.address}</dd>
        <dt>{words.tab}</dt>
        <dd>{card.tab}</dd>
      </dl>
      {failure !== null && <div className="secret-ask__error" role="alert">{say(failure)}</div>}
      <div className="permission__actions secret-ask__actions">
        <Tipped inline tip={words.declineTip}>
          <button type="button" className="button" disabled={sending} onClick={() => answer('deny')}>
            {words.decline}
          </button>
        </Tipped>
        {card.kind === 'open' && (
          <Tipped inline tip={words.projectTip}>
            <button type="button" className="button" disabled={sending} onClick={() => answer('project')}>
              {words.project}
            </button>
          </Tipped>
        )}
        <Tipped inline tip={card.kind === 'secret' ? words.secretTip : card.kind === 'open' ? words.onceTip : words.actTip}>
          <button type="button" className="button button--primary" disabled={sending} onClick={() => answer(card.kind === 'secret' ? 'project' : 'once')}>
            {card.kind === 'secret' ? words.allow : words.once}
          </button>
        </Tipped>
      </div>
    </div>
  )
}
