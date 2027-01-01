import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useBackdropClose } from './backdrop.js'
import { CloseIcon } from './icons.js'
import { closeUnheard } from './windowExit.js'
import './listWindow.css'

interface Props {
  /** The window's own class, for what is its own. */
  className: string
  /** The window's name for a screen reader, where the title alone says too little. */
  label?: string
  title: string
  /** A line under the title: what the list is of. */
  note?: ReactNode
  find: string
  search: string
  onSearch: (search: string) => void
  /** What stands between the search and the list. */
  notes?: ReactNode
  list: Ref<HTMLDivElement>
  foot: ReactNode
  children: ReactNode
  onClose: () => void
  /** Out of the way for a while, as it is: closed, so what is under it takes the pointer and a drag, and open again after. */
  away?: boolean
}

/**
 * A window over a searched list cut into pages: the title, the search, the rows and a foot. Its height does not change
 * with what is found, so its owner fits as many rows as the list holds; a phone has it over the whole screen.
 */
export function ListWindow({ className, label, title, note, find, search, onSearch, notes, list, foot, children, onClose, away = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const narrow = useNarrow()
  const backdrop = useBackdropClose(dialog, onClose)

  useEffect(() => {
    const element = dialog.current
    if (element === null || element.open !== away) return
    if (away) closeUnheard(element)
    else element.showModal()
  }, [away])

  return (
    <dialog
      ref={dialog}
      className={`list-window ${className}`}
      aria-label={label ?? title}
      // The window around is above it in React's tree: neither its close request nor its Escape may reach it.
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
      }}
      {...backdrop}
    >
      <div className="list-window__box">
        <header className="list-window__head">
          <h2 className="list-window__title">{title}</h2>
          <button type="button" className="icon-button list-window__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {note !== undefined && <p className="list-window__about">{note}</p>}
        <div className="list-window__find">
          <input type="search" value={search} placeholder={find} aria-label={find} autoFocus={!narrow} onChange={(event) => onSearch(event.target.value)} />
        </div>
        {notes}
        <div ref={list} className="list-window__list">
          {children}
        </div>
        <footer className="list-window__foot">{foot}</footer>
      </div>
    </dialog>
  )
}
