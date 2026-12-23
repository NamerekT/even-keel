import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { PagePicker } from '../../../src/browser/live.js'
import { t } from '../i18n/index.js'
import { revealOption } from '../ui/listReading.js'
import { place } from '../ui/Select.js'
import { stepOf } from '../ui/selectKeys.js'
import { fieldAt, openAtField } from './LivePicker.js'
import '../ui/select.css'

export interface SuggestionsHandle {
  /** A key pressed over the page; `true` — it was the list's and is not for the page. */
  takes(event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean
  close(): void
}

interface Props {
  picker: PagePicker
  /** How much smaller the picture is than the page. */
  fit: number
  /** `null` — closed with nothing picked. */
  onPick: (value: string | null) => void
  /** The id of the option the arrows stand on: the field with the keyboard names it. */
  onActive: (option: string | undefined) => void
  handle: Ref<SuggestionsHandle>
}

/**
 * The suggestions of the page's field (BTN-2317), at the field itself: the browser does not draw them in the picture. The
 * keyboard stays with the page, where the person types on; the list takes only the arrows, Escape, and Enter on an option.
 */
export function PageSuggestions({ picker, fit, onPick, onActive, handle }: Props) {
  const { id, options, box, name } = picker
  const anchor = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState(-1)
  // The machine is told, and its answer takes a moment: the list is gone at once.
  const [open, setOpen] = useState(true)
  const pointed = useRef(false)
  const optionId = (index: number) => `${id}-${index}`

  const answer = (picked: string | null) => {
    if (!open) return
    setOpen(false)
    onPick(picked)
  }
  const close = useRef(() => {})
  close.current = () => answer(null)

  useImperativeHandle(handle, () => ({
    takes: ({ key, isComposing, altKey, ctrlKey, metaKey, shiftKey }) => {
      if (!open || isComposing || altKey || ctrlKey || metaKey || shiftKey) return false
      if (key === 'Escape') answer(null)
      else if (key === 'ArrowDown' || key === 'ArrowUp') setActive(stepOf(key, active, options.length)!)
      else if (key === 'Enter' && options[active] !== undefined) answer(options[active].value)
      else return false
      return true
    },
    close: () => answer(null),
  }))

  useLayoutEffect(() => {
    if (!open || popup.current === null || anchor.current === null) return
    // A press on the picture is the page's own, and closes the list there.
    return openAtField(popup.current, anchor.current, () => close.current(), anchor.current.parentElement)
  }, [open, box.x, box.y, box.width, box.height, fit])

  // Typing narrows the list; it is placed again, so one opened above the field stays glued to it.
  const offered = options.map((option) => option.value).join('\n')
  useLayoutEffect(() => {
    setActive(-1)
    if (popup.current !== null && anchor.current !== null) place(popup.current, anchor.current.getBoundingClientRect())
  }, [offered])

  useEffect(() => {
    const byPointer = pointed.current
    pointed.current = false
    const option = list.current?.children[active]
    if (option instanceof HTMLElement && !byPointer) revealOption(list.current!, option)
  }, [active])

  const told = open && active >= 0 ? optionId(active) : undefined
  useEffect(() => onActive(told), [told])
  useEffect(() => () => onActive(undefined), [])

  return (
    <>
      <div ref={anchor} className="live-picture__field" style={fieldAt(box, fit)} />
      {open && (
        <div
          ref={popup}
          popover="manual"
          className="select__list"
          // The press would take the keyboard off the page.
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul ref={list} role="listbox" className="select__options" aria-label={name ?? t.session.chat.live.picker.of.datalist}>
            {options.map((option, index) => (
              <li
                key={option.value}
                id={optionId(index)}
                role="option"
                className="select__option"
                aria-selected={false}
                data-active={index === active}
                onPointerMove={() => {
                  if (index === active) return
                  pointed.current = true
                  setActive(index)
                }}
                onClick={() => answer(option.value)}
              >
                <span className="select__label">{option.label}</span>
                {option.note !== undefined && <span className="select__aside">{option.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
