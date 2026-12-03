import type { KeyKind } from '../../../src/account/model.js'
import { t } from '../i18n/index.js'
import type { KeyPlace, KeySource } from '../keySources.js'
import { ChevronIcon } from '../ui/icons.js'
import { usePopoverMenu } from '../ui/usePopoverMenu.js'
import '../ui/projects.css'
import './roles.css'
import './keyFrom.css'

/** A key picked from another place: the folder it is in and where, never the key. */
export interface PickedKey {
  place: KeyPlace
  key: KeySource
}

const EDGE = 8
const GAP = 4

/** Under the link, its right edge on the link's; above it when the viewport ends first. */
function placeRight(element: HTMLElement, at: DOMRect) {
  const width = element.offsetWidth
  const height = element.offsetHeight
  const left = Math.min(Math.max(EDGE, at.right - width), window.innerWidth - width - EDGE)
  const below = at.bottom + GAP
  const top = below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, at.top - GAP - height)
  element.style.left = `${left}px`
  element.style.top = `${top}px`
}

/** Provider names, never translated: OpenCode's key window names whose each key is. */
const KINDS: Partial<Record<KeyKind, string>> = { anthropic: 'Anthropic', openai: 'OpenAI', openrouter: 'OpenRouter' }

/** Where a place is, as its heading and a picked key's line name it. */
export const placeLabel = (place: KeyPlace): string => (place.place === 'hub' ? t.machinePanel.view.keyFromHub : place.name)

/**
 * "Use a key from another place" of a machine's key window (EKR-155): the keys of the hub and the other machines by
 * place, each by its account's name and tail; a machine off the link shows its keys greyed.
 */
export function KeyFromElsewhere({ places, token, kinds, disabled, onPick }: {
  places: KeyPlace[]
  /** Copilot's window: a token, not a key. */
  token: boolean
  /** Name each key's provider: the window takes more than one. */
  kinds: boolean
  disabled: boolean
  onPick: (picked: PickedKey) => void
}) {
  const view = t.machinePanel.view
  const { open, setOpen, root, button, menu, onKeyDown } = usePopoverMenu<HTMLUListElement>(placeRight)
  return (
    <div className="key-from" ref={root}>
      <button ref={button} type="button" className="link-button key-from__open" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {token ? view.keyFromToken : view.keyFrom}
        <ChevronIcon />
      </button>
      <ul ref={menu} popover="manual" role="menu" className="roles__menu key-from__menu" onKeyDown={onKeyDown}>
        {open && places.map((place) => [
          <li key={`${place.place}:head`} role="none" className="key-from__place">
            <span className="key-from__dot" style={place.color === null ? undefined : { background: place.color }} />
            <span className="key-from__place-name">{placeLabel(place)}</span>
            {!place.online && <span className="key-from__away">{view.keyFromAway}</span>}
          </li>,
          ...place.keys.map((key) => (
            <li key={`${place.place}:${key.from}`} role="none">
              <button
                type="button"
                role="menuitem"
                className="roles__offer key-from__key"
                // Not `disabled`: a disabled button takes no hover, and the heading says why.
                aria-disabled={!place.online}
                onClick={() => {
                  if (!place.online) return
                  setOpen(false)
                  onPick({ place, key })
                }}
              >
                <span className="key-from__name">
                  <b>{key.name}</b>
                  {kinds && KINDS[key.kind] !== undefined && <span className="key-from__kind">{KINDS[key.kind]}</span>}
                </span>
                <span className="key-from__tail">…{key.tail}</span>
              </button>
            </li>
          )),
        ])}
      </ul>
    </div>
  )
}
