import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n/index.js'
import { usePhone } from '../layout/usePhone.js'
import { ChevronIcon } from './icons.js'
import { keepBeside, standBeside } from './keepBeside.js'
import { listLoaderOf, listLookOf, revealOption, useListGlide } from './listReading.js'
import { fromLayerAbove } from './layers.js'
import { Loader } from './Loader.js'
import { useLoader } from './loaderPhase.js'
import { matchOf, narrowed, stepOf } from './selectKeys.js'
import { optionIdOf, SelectOptions, type SelectOption } from './SelectOptions.js'
import { SelectSheet } from './SelectSheet.js'
import './select.css'

export type { SelectOption }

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
 * With `search`, typing goes into the field atop the list and narrows it instead. On a phone the options are a sheet
 * from the bottom (`SelectSheet`), whatever their number.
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
  const optionId = (index: number) => optionIdOf(listId, index)
  const phone = usePhone()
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
  }, [visible, phone])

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
  const pick = (index: number, leave: () => void) => {
    const option = shown[index]
    if (option?.unavailable !== undefined) return
    if (option !== undefined && option.value !== value) onChange(option.value)
    leave()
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

  const onKeyDown = (event: KeyboardEvent, leave = () => close(true)) => {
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
      // Open already — a phone's sheet, whose rows have the keys: the next letters go into the field themselves.
      field.current?.focus()
    } else if (key === 'Enter' || (key === ' ' && !typing(event)) || (!open && (key === 'ArrowDown' || key === 'ArrowUp'))) {
      event.preventDefault()
      if (!open) show(Math.max(chosen, 0))
      else if (listed) pick(active, leave)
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
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>, leave: () => void) => {
    const { key } = event
    if (phone && (key === 'Escape' || key === 'Tab')) return
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      leave()
    } else if (key === 'Tab') {
      // Back on the button before the browser moves on, so Tab goes to the field after it.
      leave()
    } else if (key === 'Enter') {
      event.preventDefault()
      if (listed && active >= 0) pick(active, leave)
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      setActive(stepOf(key, active, shown.length) ?? -1)
    }
  }

  const searchField = (leave: () => void) =>
    visible &&
    search !== undefined && (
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
        onKeyDown={(event) => onSearchKeyDown(event, leave)}
      />
    )
  const reading = loader !== null && <Loader phase={loader} label={t.common.readingOptions} fit="menu" />
  const rows = (leave: () => void, more: HTMLAttributes<HTMLUListElement>) => (
    <SelectOptions {...more} ref={list} id={listId} options={listed ? shown : []} value={value} active={active} onPoint={point} onPick={(index) => pick(index, leave)} />
  )
  const none = listed && search !== undefined && !shown.some((option) => option.always !== true) && <p className="select__none">{search.none}</p>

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
        onKeyDown={(event) => onKeyDown(event)}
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
        !phone &&
        createPortal(
          <div ref={popup} popover="manual" className="select__list">
            {searchField(() => close(true))}
            {reading}
            {rows(() => close(true), { 'aria-label': label })}
            {none}
          </div>,
          host,
        )}
      {host !== null &&
        phone &&
        visible &&
        createPortal(
          <SelectSheet
            owner={button}
            label={label}
            list={list}
            listed={listed}
            search={searchField}
            pinned={search !== undefined}
            loader={reading}
            none={none}
            options={(leave) =>
              rows(leave, {
                'aria-label': label,
                'aria-activedescendant': listed && active >= 0 ? optionId(active) : undefined,
                tabIndex: 0,
                onKeyDown: (event) => event.key !== 'Escape' && event.key !== 'Tab' && onKeyDown(event, leave),
              })
            }
            onClose={() => close(false)}
          />,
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
