import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { FoldPresence } from '../ui/Fold.js'
import { ConsentBanner } from './ConsentBanner.js'
import { setConsentNote, type ConsentNote, type ConsentShown } from './consentPlace.js'

/** The place of the browser's question over the chat's field or over its tab (`useConsentShown`). */
export function ConsentSpot({ owner, shown, onTab = false }: { owner: string; shown: ConsentShown | null; onTab?: boolean }) {
  return (
    <FoldPresence className={onTab ? undefined : 'chat__ask'}>
      {shown?.card !== undefined ? (
        <ConsentBanner key={shown.card.id} card={shown.card} beside={shown.beside} onTab={onTab} />
      ) : shown?.note !== undefined ? (
        <Note key={shown.note.card} owner={owner} note={shown.note} />
      ) : null}
    </FoldPresence>
  )
}

/** What "Don't ask… On <site>" has done, and the way back. */
function Note({ owner, note }: { owner: string; note: ConsentNote }) {
  const { send, sending, failure } = useCommand()
  const words = t.session.chat.consent.quiet
  const undo = async () => {
    if (await send('consent/askAgain', { project: note.project, site: note.site })) setConsentNote(owner, null)
  }
  return (
    <div className="consent-done" role="status">
      <div className="consent-done__text">
        {words.done(note.site)}
        <span className="consent__about">{words.doneAbout}</span>
        {failure !== null && <span className="consent-done__error" role="alert">{say(failure)}</span>}
      </div>
      <button type="button" className="link-button" disabled={sending || !note.done} onClick={() => void undo()}>
        {words.again}
      </button>
    </div>
  )
}
