import { useEffect, useId, useRef, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useBackdropClose } from './backdrop.js'
import { CloseIcon } from './icons.js'
import { standOnKeyboard } from './keepBeside.js'
import { useSheetMotion } from './sheetMotion.js'
import './bottomSheet.css'

/**
 * A phone's sheet from the bottom of the screen (BTN-1948): a modal with its title and ✕, closed by a press on the
 * dimmed page above it, by Escape or by a finger pulling it down. It slides out before `onClose` (`sheetMotion.ts`); a
 * child that closes it itself takes that way out as the argument of a function child. A phone's keyboard lifts it. The
 * chat's "+" on a touch screen, the phone chat's Usage and a `Select` on a phone open one.
 *
 * With `peek`, the height of its upper part that must show, px, it opens half-way, cut there, and a pull up opens it
 * whole (BTN-2413); `null` from it, or content hardly taller, leaves the sheet its one place.
 */
export function BottomSheet({
  title,
  onClose,
  className,
  peek,
  children,
}: {
  title: ReactNode
  onClose: () => void
  className?: string
  peek?: (sheet: HTMLElement) => number | null
  children: ReactNode | ((leave: () => void) => ReactNode)
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const { leave, refit } = useSheetMotion(dialog, onClose, peek)
  const backdrop = useBackdropClose(dialog, leave, { exit: false })
  useEffect(() => {
    if (dialog.current === null) return
    dialog.current.showModal()
    return standOnKeyboard(dialog.current, refit)
  }, [])
  return (
    <dialog
      ref={dialog}
      className={`bottom-sheet${peek === undefined ? '' : ' bottom-sheet--peeks'}${className === undefined ? '' : ` ${className}`}`}
      aria-labelledby={heading}
      // Only the sheet's own close request: a `cancel` from inside it (a file picker closed without a file, BTN-1907,
      // BTN-1897) bubbles here through React's tree too.
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        leave()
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
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={leave}>
            <CloseIcon />
          </button>
        </header>
        {typeof children === 'function' ? children(leave) : children}
      </div>
    </dialog>
  )
}
