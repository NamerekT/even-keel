import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n/index.js'
import { CheckIcon, ChevronIcon } from './icons.js'
import { keepBeside, standBeside } from './keepBeside.js'
import { listLoaderOf, listLookOf, revealOption, useListGlide } from './listReading.js'
import { fromLayerAbove } from './layers.js'
import { Loader } from './Loader.js'
import { useLoader } from './loaderPhase.js'
import { matchOf, narrowed, stepOf } from './selectKeys.js'
import './select.css'

export interface SelectOption {
  value: string
  label: string
  /** An option remains reachable with the keyboard so its reason can be read. */
  unavailable?: string
  /** Before the label, in the list and in the field. */
  icon?: ReactNode
  /** After the label, in the list and in the field: a note or a mark of the option's state. */
  aside?: ReactNode
  /** More text the search field finds the option by, such as what `aside` shows. */
  keywords?: string
  /** Under the label in the list: what picking it leads to now. The option stays pickable, unlike `unavailable`. */
  note?: string
  /** The options of one key stand together under its head, drawn once and no option itself. */
  group?: { key: string; head: ReactNode }
  /** An action rather than a value ("New…"): at the end of the list under any search, a line above the first. */
  always?: boolean
}

interface SelectProps {
  value: string
  options: readonly SelectOption[]
  onChange: (value: string) => void
  id?: string
  /** The look of the field it stands in, e.g. `settings__text`. */
  className?: string
  /** The name when no `<label>` points at it. */
  label?: string
  invalid?: boolean
  disabled?: boolean
  /** A search field atop the open list, for a list too long to scroll: its placeholder and the line when nothing fits. */
  search?: { placeholder: string; none: string }
  /** The options are still read: the list opened meanwhile shows the loader and glides to them once they come (BTN-1257). */
  loading?: boolean
  /** The picked value is on its way (`useOptimistic`): the field stays open to a new pick, which folds into the command. */
  busy?: boolean
  /** What the button shows in place of the picked option: a value whose row in the list reads otherwise. */
  face?: Pick<SelectOption, 'icon' | 'label' | 'aside'>
}

const TYPING_MS = 500
const EDGE = 8

/**
 * A pick from a list instead of the native select: a combobox button whose options open in the top layer,
 * so a panel or a table cell does not clip them. Keys as in a native select: arrows, Home, End, Enter, Space, Escape, typing.
 * With `search`, typing goes into the field atop the list and narrows it instead.
 */
export function Select({ value, options, onChange, id, className = '', label, invalid = false, disabled = false, search, loading = false, busy: onTheWay = false, face }: SelectProps) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [query, setQuery] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const typed = useRef({ text: '', at: -Infinity })
  // The option under the pointer is in sight: scrolling to it would slide the list under the mouse.
  const pointed = useRef(false)
  // A modal <dialog> makes everything outside it inert, so a list in the body would show but take no clicks.
  const [host, setHost] = useState<HTMLElement | null>(null)
  const listId = useId()
  const shown = useMemo(() => (search === undefined ? options : narrowed(options, query)), [options, query, search])
  const chosen = shown.findIndex((option) => option.value === value)
  const optionId = (index: number) => `${listId}-${index}`
  const busy = open && loading
  const loader = listLoaderOf(useLoader(busy), busy)
  // A list with a search stays open with none fitting: it says so under the field.
  const look = listLookOf(open, loader, search === undefined ? shown.length : Math.max(shown.length, 1))
  const visible = look !== 'closed'
  const listed = look === 'options'

  useLayoutEffect(() => {
    const element = popup.current
    const owner = button.current
    if (!visible || element === null || owner === null) return
    element.showPopover()
    element.style.width = ''
    place(element, owner.getBoundingClientRect())
    // A search narrows the list; the width it opened with stays, so the list does not jump under the typing.
    if (search !== undefined) element.style.width = `${element.offsetWidth}px`
    const input = field.current
    if (input !== null) {
      input.focus({ preventScroll: true })
      input.setSelectionRange(input.value.length, input.value.length)
    }
    const away = (event: Event) => {
      if (!(event.target instanceof Node && (owner.contains(event.target) || element.contains(event.target))) && !fromLayerAbove(owner, event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    const leave = keepBeside(owner, element, () => place(element, owner.getBoundingClientRect()), () => setOpen(false))
    return () => {
      document.removeEventListener('pointerdown', away)
      leave()
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [visible])

  useLayoutEffect(() => {
    const owner = button.current
    if (visible && search !== undefined && popup.current !== null && owner !== null) place(popup.current, owner.getBoundingClientRect())
  }, [visible, search, shown.length])

  useListGlide(popup, look, (element) => button.current !== null && place(element, button.current.getBoundingClientRect()), search !== undefined)

  useLayoutEffect(() => setHost(button.current?.closest('dialog') ?? document.body), [])

  // Nothing to pick and nothing read: the window is gone, so the next press opens it again rather than closing it.
  useEffect(() => {
    if (open && !visible) close(false)
  }, [open, visible])

  useEffect(() => {
    const byPointer = pointed.current
    pointed.current = false
    if (!listed || active < 0 || byPointer || list.current === null) return
    const option = list.current.querySelectorAll<HTMLElement>('[role="option"]')[active]
    if (option !== undefined) revealOption(list.current, option)
  }, [listed, active])

  const point = (index: number) => {
    if (index === active) return
    pointed.current = true
    setActive(index)
  }

  const show = (at: number) => {
    setActive(at)
    setOpen(true)
  }
  const close = (refocus: boolean) => {
    setOpen(false)
    setQuery('')
    if (refocus && search !== undefined) button.current?.focus()
  }
  const pick = (index: number) => {
    const option = shown[index]
    if (option?.unavailable !== undefined) return
    if (option !== undefined && option.value !== value) onChange(option.value)
    close(true)
  }
  const typing = (event: KeyboardEvent) => event.timeStamp - typed.current.at < TYPING_MS && typed.current.text !== ''
  const type = (event: KeyboardEvent) => {
    const text = typing(event) ? typed.current.text + event.key : event.key
    typed.current = { text, at: event.timeStamp }
    const match = matchOf(
      options.map((option) => option.label),
      text,
      open ? active : chosen,
    )
    if (match >= 0) show(match)
  }
  const narrow = (text: string) => {
    setQuery(text)
    setActive(0)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const { key } = event
    const printable = key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
    if (open && key === 'Escape') {
      event.preventDefault()
      // The panel around would take the same Escape as its own close.
      event.stopPropagation()
      close(false)
    } else if (open && key === 'Tab') {
      close(false)
    } else if (search !== undefined && printable && key !== ' ') {
      event.preventDefault()
      narrow(key)
      setOpen(true)
    } else if (key === 'Enter' || (key === ' ' && !typing(event)) || (!open && (key === 'ArrowDown' || key === 'ArrowUp'))) {
      event.preventDefault()
      if (!open) show(Math.max(chosen, 0))
      else if (listed) pick(active)
    } else if (printable) {
      event.preventDefault()
      type(event)
    } else {
      const step = stepOf(key, open ? active : chosen, shown.length)
      if (step === undefined) return
      event.preventDefault()
      show(step)
    }
  }

  // Home and End stay with the text of the field.
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { key } = event
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (key === 'Tab') {
      // Back on the button before the browser moves on, so Tab goes to the field after it.
      close(true)
    } else if (key === 'Enter') {
      event.preventDefault()
      if (listed && active >= 0) pick(active)
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      setActive(stepOf(key, active, shown.length) ?? -1)
    }
  }

  const current = face ?? options.find((option) => option.value === value)
  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        className={`select ${className}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={listed && active >= 0 && search === undefined ? optionId(active) : undefined}
        aria-busy={loader !== null || onTheWay || undefined}
        aria-invalid={invalid}
        disabled={disabled}
        onClick={(event) => {
          // Safari leaves a pressed button without the focus, and the keys of the list are the button's.
          event.currentTarget.focus({ preventScroll: true })
          if (open) close(false)
          else show(Math.max(chosen, 0))
        }}
        onKeyDown={onKeyDown}
        // Space on a button clicks it on release; the press already opened or picked.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
      >
        {current?.icon !== undefined && <span className="select__icon">{current.icon}</span>}
        <span className="select__value">{current?.label ?? value}</span>
        {current?.aside}
        <ChevronIcon />
      </button>
      {/* Out of the field: inside a <label> a press on an option would also click the button and open the list again. */}
      {host !== null &&
        createPortal(
          <div ref={popup} popover="manual" className="select__list">
            {visible && search !== undefined && (
              <input
                ref={field}
                className="select__search"
                type="search"
                value={query}
                placeholder={search.placeholder}
                aria-label={search.placeholder}
                aria-controls={listId}
                aria-activedescendant={active >= 0 ? optionId(active) : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => narrow(event.target.value)}
                onKeyDown={onSearchKeyDown}
              />
            )}
            {loader !== null && <Loader phase={loader} label={t.common.readingOptions} fit="menu" />}
            <ul ref={list} id={listId} role="listbox" className="select__options" aria-label={label}>
              {listed &&
                shown.map((option, index) => {
                  const before = shown[index - 1]
                  const reason = option.unavailable ?? option.note
                  return (
                    <Fragment key={option.value}>
                      {option.group !== undefined && option.group.key !== before?.group?.key && (
                        <li role="presentation" className="select__group" onPointerDown={(event) => event.preventDefault()}>
                          {option.group.head}
                        </li>
                      )}
                      {option.always === true && before !== undefined && before.always !== true && <li role="presentation" className="select__line" />}
                      <li
                        id={optionId(index)}
                        role="option"
                        className="select__option"
                        aria-selected={option.value === value}
                        aria-disabled={option.unavailable !== undefined || undefined}
                        data-active={index === active}
                        // The focus stays on the button or the search field, whose keys drive the list.
                        onPointerDown={(event) => event.preventDefault()}
                        onPointerMove={() => point(index)}
                        onClick={() => pick(index)}
                      >
                        {option.icon !== undefined && <span className="select__icon">{option.icon}</span>}
                        <span className="select__label">{option.label}{reason !== undefined && <span className="select__reason">{reason}</span>}</span>
                        {option.aside}
                        {option.value === value && <CheckIcon />}
                      </li>
                    </Fragment>
                  )
                })}
            </ul>
            {listed && search !== undefined && !shown.some((option) => option.always !== true) && <p className="select__none">{search.none}</p>}
          </div>,
          host,
        )}
    </>
  )
}

/** Under the button and at least as wide, its left edge on the button's; above it when the viewport ends first. */
export function place(element: HTMLElement, at: DOMRect) {
  element.style.minWidth = `${at.width}px`
  // A left kept from the last place would cap the shrink-to-fit width at the room right of it.
  element.style.left = '0px'
  element.style.left = `${Math.min(Math.max(EDGE, at.left), window.innerWidth - element.offsetWidth - EDGE)}px`
  standBeside(element, at)
}
