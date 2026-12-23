import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { FoldPresence } from '../ui/Fold.js'
import { useBrowserSwitch } from './browserOffer.js'
import { ComposerBanner } from './ComposerBanner.js'
import { useSeenHint, type SiteHint } from './siteHint.js'

/**
 * The hint over the field (BTN-2225): the site of this session can be watched beside the chat once the browser is on.
 * `waits` — something else stands over the field; the hint comes after it, and nobody has seen it till then.
 */
export function SiteHintBanner({ hint, waits }: { hint: SiteHint | null; waits: boolean }) {
  const shown = waits ? null : hint
  useSeenHint(shown)
  return <FoldPresence className="chat__banner chat__banner--accept">{shown !== null && <Banner hint={shown} />}</FoldPresence>
}

function Banner({ hint: { project, name, address } }: { hint: SiteHint }) {
  const words = t.session.browserOffer
  const { send, failure: refused } = useCommand()
  const close = () => void send('siteOffer/close', { project })
  // Turned on once, the package needs no hint, though the project may turn it off again.
  const { button, failure } = useBrowserSwitch(project, 'offer', close)
  const error = failure ?? refused
  return (
    <ComposerBanner className="chat-banner--offer" actions={button(name)} closeTip={words.close} onClose={close}>
      {words.site(address)} <span className="chat-banner__aside">{words.download}</span>
      {error !== null && <span className="chat-banner__error" role="alert">{say(error)}</span>}
    </ComposerBanner>
  )
}
