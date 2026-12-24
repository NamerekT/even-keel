import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { ChevronIcon, PaperclipIcon, PlugIcon, PlusIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { menuStep, usePopoverMenu } from '../ui/usePopoverMenu.js'
import { ChatPackageList, thirdRowCut, useChatPackages, type ChatPackages, type PackagesOwner } from './ChatPackageList.js'
import { AttachSheet, FileInput, FILES } from './ComposerFiles.js'
import { fittingRows } from './chatPackages.js'
import '../ui/moreMenu.css'
import './chatAttach.css'

const EDGE = 8
/** From the button up to the field's upper edge and a little over it. */
const GAP = 12
/** What stands over the rows: the list's head, the price line whether it shows or not, and the paddings. */
const OVER_ROWS = 72
const ROW = 36
/** The menu with the list beside it, and one over the other in a window too narrow for that (`chatAttach.css`). */
const BESIDE = 550
const STACKED = 328
const STACK_BELOW = 600
const MENU_HEIGHT = 90

/** Over the button, its lower edge in place: the list grows up, so a line that comes over the rows does not move them. */
function placeOver(element: HTMLElement, at: DOMRect) {
  const stacked = window.innerWidth <= STACK_BELOW
  element.style.left = `${Math.max(EDGE, Math.min(at.left, window.innerWidth - (stacked ? STACKED : BESIDE) - EDGE))}px`
  element.style.bottom = `${window.innerHeight - at.top + GAP}px`
  const room = at.top - GAP - EDGE - OVER_ROWS - (stacked ? MENU_HEIGHT : 0)
  element.style.setProperty('--packages-rows', String(fittingRows(room, ROW)))
}

/**
 * The "+" of a project chat (BTN-2320): with a mouse a menu of the file picker and the chat's packages, on a touch
 * screen the sheet of `AttachButton` with the packages under its tiles.
 */
export function ChatAttach({ owner, sending, onAttach }: { owner: PackagesOwner; sending: boolean; onAttach: (files: File[]) => void }) {
  const coarse = useCoarsePointer()
  const packages = useChatPackages(owner)
  const [sheet, setSheet] = useState(false)
  const menu = usePopoverMenu<HTMLDivElement>(placeOver)
  const input = useRef<HTMLInputElement>(null)
  const text = t.session.chat.attachMenu
  return (
    <div className="chat-attach" ref={menu.root}>
      <Tipped inline acts align="start" tip={text.menu} off={menu.open || coarse}>
        <button
          ref={menu.button}
          type="button"
          className={`chat__icon chat__attach${sending ? ' chat__attach--off' : ''}`}
          aria-label={text.menu}
          aria-haspopup={coarse ? 'dialog' : 'menu'}
          aria-expanded={coarse ? undefined : menu.open}
          disabled={sending}
          onClick={() => (coarse ? setSheet(true) : menu.setOpen(!menu.open))}
        >
          <PlusIcon />
        </button>
      </Tipped>
      {coarse ? (
        sheet && (
          <AttachSheet title={text.title} onClose={() => setSheet(false)} onPick={onAttach} peek={thirdRowCut}>
            <ChatPackageList packages={packages} />
          </AttachSheet>
        )
      ) : (
        <>
          {/* Outside the menu: the files come after it has closed. */}
          <span hidden>
            <FileInput ref={input} source={FILES} label={t.session.chat.attach} disabled={sending} onFiles={onAttach} />
          </span>
          <div ref={menu.menu} popover="manual" className="attach-menu">
            {menu.open && <AttachMenu packages={packages} input={input} onClose={() => menu.setOpen(false)} onKeyDown={menu.onKeyDown} />}
          </div>
        </>
      )}
    </div>
  )
}

interface MenuProps {
  packages: ChatPackages
  input: RefObject<HTMLInputElement | null>
  onClose: () => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}

function AttachMenu({ packages, input, onClose, onKeyDown }: MenuProps) {
  const [open, setOpen] = useState(false)
  const items = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLElement>(null)
  // Opened from the keyboard, the list takes the focus; a mouse leaves it where it was.
  const [entered, setEntered] = useState(0)
  const text = t.session.chat.attachMenu
  const on = packages.rows.filter((row) => row.enabled).length

  useEffect(() => {
    if (entered > 0) list.current?.querySelector<HTMLElement>('[role="switch"]')?.focus()
  }, [entered])

  const enter = () => {
    setOpen(true)
    setEntered((count) => count + 1)
  }
  const moves = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const inside = list.current?.contains(target) === true
    if (event.key === 'ArrowRight' && target === opener.current) enter()
    else if (event.key === 'ArrowLeft' && inside) opener.current?.focus()
    else {
      // The arrows go round one column, not from the menu into the list.
      const column = [...((inside ? list.current : items.current)?.querySelectorAll<HTMLElement>('button') ?? [])]
      const next = menuStep(event.key, column.indexOf(target), column.length)
      if (next === undefined) return onKeyDown(event)
      column[next]!.focus()
    }
    event.preventDefault()
  }

  return (
    <div className="attach-menu__columns" onKeyDown={moves}>
      <div ref={items} role="menu" aria-label={text.menu} className="attach-menu__items">
        <button
          type="button"
          role="menuitem"
          className="more-menu__item attach-menu__item"
          onClick={() => {
            onClose()
            input.current?.click()
          }}
        >
          <span className="more-menu__icon">
            <PaperclipIcon />
          </span>
          {t.session.chat.attach}
        </button>
        <button
          ref={opener}
          type="button"
          role="menuitem"
          className="more-menu__item attach-menu__item"
          aria-haspopup="true"
          aria-expanded={open}
          // A click with no pointer behind it is Enter or Space.
          onClick={(event) => (event.detail === 0 ? enter() : setOpen(!open))}
        >
          <span className="more-menu__icon">
            <PlugIcon />
          </span>
          {text.packages}
          <span className="attach-menu__count">{text.count(on, packages.rows.length)}</span>
          <span className="more-menu__icon attach-menu__aside">
            <ChevronIcon />
          </span>
        </button>
      </div>
      {open && <ChatPackageList ref={list} packages={packages} className="attach-menu__list" />}
    </div>
  )
}
