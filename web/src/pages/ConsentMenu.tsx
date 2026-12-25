import { useNavigate } from 'react-router'
import type { ConsentCard } from '../../../src/browser/consents.js'
import { t } from '../i18n/index.js'
import { SETTING_PARAM } from '../search/settings.js'
import { ChevronIcon } from '../ui/icons.js'
import { standBeside, standOver } from '../ui/keepBeside.js'
import { usePopoverMenu } from '../ui/usePopoverMenu.js'
import '../ui/moreMenu.css'

type Kind = Exclude<ConsentCard['kind'], 'secret'>

/** The shared switch of each kind of question. */
const SWITCH = { open: 'browserAskForeign', press: 'browserAskRisky', send: 'browserAskSend', file: 'browserAskFiles' } as const satisfies Record<Kind, string>

const EDGE = 8

function placeAt(down: boolean) {
  return (element: HTMLElement, at: DOMRect) => {
    element.style.left = `${Math.max(EDGE, Math.min(at.left, window.innerWidth - element.offsetWidth - EDGE))}px`
    if (down) standBeside(element, at)
    else standOver(element, at)
  }
}

interface Props {
  kind: Kind
  site: string
  /** The menu opens under the button: over the chat's field there is no room there. */
  down: boolean
  disabled: boolean
  onSite: () => void
}

/** "Don't ask…" of a browser's question (BTN-2448): for the site alone, or the switch of all such questions in the settings. */
export function ConsentMenu({ kind, site, down, disabled, onSite }: Props) {
  const { open, setOpen, root, button, menu, onKeyDown } = usePopoverMenu<HTMLUListElement>(placeAt(down))
  const navigate = useNavigate()
  const words = t.session.chat.consent.quiet
  const items = [
    { label: words.site(site), about: words.siteAbout, pick: onSite },
    { label: words.anywhere, about: words.anywhereAbout(t.shared[SWITCH[kind]]), pick: () => void navigate(`/settings?${SETTING_PARAM}=${SWITCH[kind]}`) },
  ]
  return (
    <div className={`consent__quiet${down ? ' consent__quiet--down' : ''}${kind === 'open' ? ' consent__quiet--last' : ''}`} ref={root}>
      <button ref={button} type="button" className="consent__quiet-button" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {words.button}
        <ChevronIcon />
      </button>
      <ul ref={menu} popover="manual" role="menu" className="more-menu__list consent__menu" onKeyDown={onKeyDown}>
        {open &&
          items.map(({ label, about, pick }) => (
            <li key={label} role="none">
              <button
                type="button"
                role="menuitem"
                className="more-menu__item"
                onClick={() => {
                  setOpen(false)
                  pick()
                }}
              >
                <span className="more-menu__label">{label}</span>
                <span className="consent__about">{about}</span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  )
}
