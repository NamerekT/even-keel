import { useState } from 'react'
import type { ConsentAnswer, ConsentCard } from '../../../src/browser/consents.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Tipped } from '../ui/Tipped.js'
import { ownerKey } from './ChatMini.js'
import { ConsentMenu } from './ConsentMenu.js'
import { setConsentNote, type ConsentNote } from './consentPlace.js'
import './permission.css'
import './secretBanner.css'
import './consent.css'

/** So many names of files are shown before "+N". */
const FILES = 3

interface Props {
  card: ConsentCard
  /** The tab the question is about stands beside the chat: the card has the colour of the tab's "waits for your answer". */
  beside: boolean
  /** It stands over the tab: its menu opens down, over the page. */
  onTab: boolean
}

/**
 * What the session's browser waits for a yes to, over the chat's field (BTN-2209): a site not the project's to open, a
 * button that pays, sends or deletes there, a request that sends, or files given to it (BTN-2211). Only a site may be allowed to the whole project.
 * "Don't ask…" turns the question off (BTN-2448). A kept secret (BTN-2210) is allowed on its address for good or not at all.
 */
export function ConsentBanner({ card, beside, onTab }: Props) {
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
  const ownSite = async () => {
    const owner = ownerKey(card)
    const note: ConsentNote = { project: card.project, site: card.site, tab: card.tab, card: card.id, done: false }
    setConsentNote(owner, note)
    const ok = await send('consent/ownSite', { id: card.id })
    setConsentNote(owner, ok ? { ...note, done: true } : null)
  }
  return (
    <div className={`permission consent${beside ? ' consent--beside' : ''}${sending ? ' permission--off' : ''}`} role="group" aria-label={title}>
      <div className="permission__head">{title}</div>
      <dl className="secret-ask__facts">
        {card.files !== undefined && (
          <>
            <dt>{words.files(card.files.length)}</dt>
            <dd>
              <Files names={card.files} />
            </dd>
          </>
        )}
        <dt>{words.address}</dt>
        <dd>{card.address}</dd>
        <dt>{words.tab}</dt>
        <dd>{card.tab}</dd>
      </dl>
      {failure !== null && <div className="secret-ask__error" role="alert">{say(failure)}</div>}
      <div className="permission__actions secret-ask__actions">
        {card.kind !== 'secret' && <ConsentMenu kind={card.kind} site={card.site} down={onTab} disabled={sending} onSite={() => void ownSite()} />}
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

function Files({ names }: { names: string[] }) {
  const [all, setAll] = useState(false)
  const more = names.length - FILES
  if (all || more <= 0) return names.join(', ')
  return (
    <>
      {names.slice(0, FILES).join(', ')}{' '}
      <button type="button" className="link-button" aria-label={t.session.chat.consent.allFiles(names.length)} onClick={() => setAll(true)}>
        +{more}
      </button>
    </>
  )
}
