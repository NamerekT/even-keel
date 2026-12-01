import { useEffect, useId, useRef, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useBackdropClose } from './backdrop.js'
import { CloseIcon } from './icons.js'
import './bottomSheet.css'

/**
 * A phone's sheet from the bottom of the screen (BTN-1948): a modal with its title and ✕, closed by a press on the
 * dimmed page above it or by Escape. The chat's "+" on a touch screen and the phone chat's Usage open one.
 */
export function BottomSheet({ title, onClose, className, children }: { title: string; onClose: () => void; className?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const backdrop = useBackdropClose(dialog, onClose)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={className === undefined ? 'bottom-sheet' : `bottom-sheet ${className}`}
      aria-labelledby={heading}
      // Only the sheet's own close request: a `cancel` from inside it (a file picker closed without a file, BTN-1907,
      // BTN-1897) bubbles here through React's tree too.
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      // The sheet is a React child of what opened it: its Escape must not also close the chat or the card around it.
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
      }}
      {...backdrop}
    >
      <div className="bottom-sheet__frame">
        <header className="bottom-sheet__head">
          <h2 id={heading} className="bottom-sheet__title">
            {title}
          </h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
