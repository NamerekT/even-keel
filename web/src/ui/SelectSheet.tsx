import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { BottomSheet } from './BottomSheet.js'
import { useHeightGlide } from './useHeightGlide.js'
import './selectSheet.css'

interface SelectSheetProps {
  /** The field the sheet is opened from: it names the sheet and takes the focus back. */
  owner: RefObject<HTMLButtonElement | null>
  /** The field's name where no `<label>` gives it. */
  label?: string
  list: RefObject<HTMLUListElement | null>
  /** The options are there, not still read. */
  listed: boolean
  /** The rows keep the height they opened with: a search narrows them, and its field must not run from the typing. */
  pinned: boolean
  /** The parts of the list; `leave` slides the sheet out. */
  search: (leave: () => void) => ReactNode
  loader: ReactNode
  none: ReactNode
  options: (leave: () => void) => ReactNode
  onClose: () => void
}

/**
 * The options of a `Select` on a phone (BTN-2247): a sheet from the bottom under the field's name instead of a list
 * beside the field. The search raises no keyboard until it is pressed, so the list is first seen whole.
 */
export function SelectSheet({ owner, label, list, listed, pinned, search, loader, none, options, onClose }: SelectSheetProps) {
  const body = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)

  useHeightGlide(body, listed)

  // After the sheet's own effect: a `<dialog>` not shown yet has no sizes and takes no focus.
  useEffect(() => {
    if (listed && pinned && rows.current !== null && list.current !== null) rows.current.style.flexBasis = `${list.current.scrollHeight}px`
  }, [listed])

  useEffect(() => {
    list.current?.focus({ preventScroll: true })
    return () => {
      if (document.activeElement === null || document.activeElement === document.body) owner.current?.focus({ preventScroll: true })
    }
  }, [])

  return (
    <BottomSheet title={label ?? fieldNameOf(owner.current)} className="select-sheet" onClose={onClose}>
      {(leave) => (
        <div ref={body} className="select-sheet__body">
          {search(leave)}
          {loader}
          <div ref={rows} className="select-sheet__rows">
            {none}
            {options(leave)}
          </div>
        </div>
      )}
    </BottomSheet>
  )
}

/** The text of the `<label>` of a field, without what the field itself shows when it stands inside it. */
function fieldNameOf(field: HTMLButtonElement | null): string {
  const label = field?.labels[0]?.cloneNode(true)
  if (!(label instanceof HTMLElement)) return ''
  for (const control of label.querySelectorAll('button')) control.remove()
  return label.textContent.trim()
}
