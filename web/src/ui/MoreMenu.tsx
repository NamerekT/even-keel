import type { ReactNode } from 'react'
import { MoreIcon } from './icons.js'
import { usePopoverMenu } from './usePopoverMenu.js'
import './moreMenu.css'

export interface MoreItem {
  label: string
  /** A destructive action: its line is in the error colour. */
  danger?: boolean
  /** Why it cannot be done now: the line stays, greyed, with the reason under it. */
  problem?: string
  /** An icon before the label; once one line has one, every line keeps its place, so the labels stand in one column. */
  icon?: ReactNode
  /** The line is a link opened in a new tab, `pick` called as it opens (BTN-1956: Remote Control of a project chat). */
  href?: string
  /** The line's native tip. */
  tip?: string
  pick: () => void
}

const EDGE = 8
const GAP = 4

/** Under the button, its right edge at the button's, so a ⋯ at a card's right corner opens inwards. */
function placeEnd(element: HTMLElement, at: DOMRect) {
  const width = element.offsetWidth
  const height = element.offsetHeight
  const left = Math.min(Math.max(EDGE, at.right - width), window.innerWidth - width - EDGE)
  const below = at.bottom + GAP
  const top = below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, at.top - GAP - height)
  element.style.left = `${left}px`
  element.style.top = `${top}px`
}

interface Props {
  items: MoreItem[]
  label: string
  disabled?: boolean
  /**
   * The quiet ⋯ of a row or a window's head (BTN-1775): no frame and no fill, `--fg-muted`, a `--fg` 8% tint while
   * pointed or open, 24 px; `--more-quiet` sets another size (28 px in a window's head beside its framed buttons).
   */
  quiet?: boolean
  /** What the button shows in place of the ⋯: a list of choices behind a worded button (BTN-2071), `label` its tip. */
  face?: ReactNode
  className?: string
}

/** The rare and destructive actions of a card behind a ⋯ button (`docs/design.md`, "Buttons"). */
export function MoreMenu({ items, label, disabled = false, quiet = false, face, className }: Props) {
  const { open, setOpen, root, button, menu, onKeyDown } = usePopoverMenu<HTMLUListElement>(placeEnd)
  if (items.length === 0) return null
  const icons = items.some((item) => item.icon !== undefined)
  const line = (item: MoreItem) => (
    <>
      <span className="more-menu__label">
        {icons && <span className="more-menu__icon">{item.icon}</span>}
        {item.label}
      </span>
      {item.problem !== undefined && <span className="more-menu__why">{item.problem}</span>}
    </>
  )
  return (
    <div className={className === undefined ? 'more-menu' : `more-menu ${className}`} ref={root}>
      <button
        ref={button}
        type="button"
        className={face !== undefined ? 'button more-menu__face' : quiet ? 'more-menu__quiet' : 'button button--small more-menu__button'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={face === undefined ? undefined : label}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {face ?? <MoreIcon />}
      </button>
      <ul ref={menu} popover="manual" role="menu" className={icons ? 'more-menu__list more-menu__list--icons' : 'more-menu__list'} onKeyDown={onKeyDown}>
        {open &&
          items.map((item, index) => (
            <li key={`${index}:${item.label}`} role="none">
              {item.href !== undefined ? (
                <a
                  role="menuitem"
                  className="more-menu__item"
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  title={item.tip}
                  onClick={() => {
                    setOpen(false)
                    item.pick()
                  }}
                >
                  {line(item)}
                </a>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className={item.danger === true ? 'more-menu__item more-menu__item--danger' : 'more-menu__item'}
                  title={item.tip}
                  // Not `disabled`: a disabled button takes no focus, and its line says why it cannot be done.
                  aria-disabled={item.problem !== undefined}
                  onClick={() => {
                    if (item.problem !== undefined) return
                    setOpen(false)
                    item.pick()
                  }}
                >
                  {line(item)}
                </button>
              )}
            </li>
          ))}
      </ul>
    </div>
  )
}
