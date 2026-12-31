import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n/index.js'
import { CheckIcon } from './icons.js'
import { keepBeside } from './keepBeside.js'
import { listLoaderOf, listLookOf, revealOption, useListGlide } from './listReading.js'
import { Loader } from './Loader.js'
import { useLoader } from './loaderPhase.js'
import { place } from './Select.js'
import { offersOf, stepOf, type Offer } from './selectKeys.js'
import './select.css'
import './suggest.css'

export type { Offer }

/** An option as the list draws it. */
interface Suggestion extends Offer {
  /** At the right end of its line, e.g. the icons of the agents that have the model. */
  mark?: ReactNode
  /** A muted line under the value, whole and wrapping, as `Select`'s: what a label means. `keywords` make it searched. */
  note?: string
}

interface SuggestFieldProps {
  value: string
  /** Offered in the list; any other value may still be typed. A string is a value without a label. */
  options: readonly (string | Suggestion)[]
  onChange: (value: string) => void
  id?: string
  /** The look of the field, e.g. `settings__text settings__text--mono`. */
  className?: string
  /** The name when no `<label>` points at it. */
  label?: string
  placeholder?: string
  invalid?: boolean
  disabled?: boolean
  /** The value is being saved: it cannot be changed, and unlike `disabled` the field keeps the focus. */
  saving?: boolean
  /** The values in the list in monospace, as the field shows them. */
  mono?: boolean
  /** The box the field stands in: the list opens beside the whole of it, as wide as it. */
  anchor?: RefObject<HTMLElement | null>
  /** The options are still read: the list opened meanwhile shows the loader and glides to them once they come (BTN-1257). */
  loading?: boolean
  /** The most rows the list shows, the best fits of the typed text: thousands of options would stall the page. */
  limit?: number
  /** A key the list did not take: Enter with no option active, Escape with the list closed. */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  /** The focus left the field. */
  onBlur?: () => void
  /** An option taken from the list, by a click or Enter, as against a value typed. */
  onPick?: (value: string) => void
}

/**
 * A text field with suggestions instead of the native datalist (BTN-583): focus selects the whole value, so typing
 * replaces it; the list opened by focus, a click or an arrow shows every option and narrows only once the user types.
 * The list opens in the top layer like `Select`'s. Arrows move through it, Enter picks, Escape closes the list alone.
 */
export function SuggestField({ value, options, onChange, id, className = '', label, placeholder, invalid = false, disabled = false, saving = false, mono = false, anchor, loading = false, limit, onKeyDown, onBlur, onPick }: SuggestFieldProps) {
  const [open, setOpen] = useState(false)
  // `null` until the user types: the list then shows every option, whatever the field holds.
  const [typed, setTyped] = useState<string | null>(null)
  const [active, setActive] = useState(-1)
  const field = useRef<HTMLInputElement>(null)
  const beside = () => anchor?.current ?? field.current
  const popup = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  // A press that focuses the field: its release would drop the selection the focus made.
  const focusing = useRef(false)
  // The option under the pointer is in sight: scrolling to it would slide the list under the mouse.
  const pointed = useRef(false)
  // A modal <dialog> makes everything outside it inert, so a list in the body would show but take no clicks.
  const [host, setHost] = useState<HTMLElement | null>(null)
  const listId = useId()
  const offers = options.map((option): Suggestion => (typeof option === 'string' ? { value: option } : option))
  const shown = offersOf(offers, typed, limit)
  const busy = open && loading
  const loader = listLoaderOf(useLoader(busy), busy)
  const look = listLookOf(open, loader, shown.length)
  const visible = look !== 'closed'
  const listed = look === 'options'
  const optionId = (index: number) => `${listId}-${index}`

  useLayoutEffect(() => setHost(field.current?.closest('dialog') ?? document.body), [])

  useLayoutEffect(() => {
    const element = popup.current
    const owner = beside()
    if (!visible || element === null || owner === null) return
    element.showPopover()
    const leave = keepBeside(owner, element, () => place(element, owner.getBoundingClientRect()), () => setOpen(false))
    return () => {
      leave()
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [visible])

  // Typing narrows the list; it is placed again, so one opened above the field stays glued to it.
  useLayoutEffect(() => {
    const owner = beside()
    if (visible && popup.current !== null && owner !== null) place(popup.current, owner.getBoundingClientRect())
  }, [visible, shown.length])

  useListGlide(popup, look, (element) => {
    const owner = beside()
    if (owner !== null) place(element, owner.getBoundingClientRect())
  })

  useEffect(() => {
    const byPointer = pointed.current
    pointed.current = false
    const box = list.current
    const item = box?.children[active]
    if (listed && !byPointer && box !== null && item instanceof HTMLElement) revealOption(box, item)
  }, [listed, active])

  const point = (index: number) => {
    if (index === active) return
    pointed.current = true
    setActive(index)
  }

  const show = () => {
    if (saving) return
    setTyped(null)
    setActive(offersOf(offers, null, limit).findIndex((option) => option.value === value))
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    setTyped(null)
    setActive(-1)
  }
  const pick = (index: number) => {
    const option = shown[index]
    if (option === undefined) return
    if (option.value !== value) onChange(option.value)
    close()
    onPick?.(option.value)
    const input = field.current
    if (input !== null) requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length))
  }

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { key } = event
    const arrow = key === 'ArrowDown' || key === 'ArrowUp'
    if (key === 'Escape' && visible) {
      event.preventDefault()
      // The panel or the dialog around would take the same Escape as its own close.
      event.stopPropagation()
      close()
    } else if (key === 'Enter' && listed && active >= 0) {
      event.preventDefault()
      pick(active)
    } else if (arrow && !visible) {
      event.preventDefault()
      show()
    } else if (arrow) {
      event.preventDefault()
      if (listed) setActive(stepOf(key, active, shown.length) ?? -1)
    } else {
      if (key === 'Tab' || key === 'Enter') close()
      if (key === 'Enter' && saving) return
      onKeyDown?.(event)
    }
  }

  return (
    <>
      <input
        ref={field}
        id={id}
        className={className}
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={listed && active >= 0 ? optionId(active) : undefined}
        aria-busy={loader !== null || saving || undefined}
        aria-invalid={invalid || undefined}
        readOnly={saving}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onPointerDown={() => {
          focusing.current = document.activeElement !== field.current
        }}
        onMouseUp={(event) => {
          if (focusing.current) event.preventDefault()
          focusing.current = false
        }}
        onFocus={(event) => {
          event.target.select()
          // A focus the page gives to show a reason under the field opens no list over it (`jumpTo`).
          if (event.target.dataset.quietFocus === undefined) show()
        }}
        onClick={() => !open && show()}
        onBlur={() => {
          close()
          onBlur?.()
        }}
        onChange={(event) => {
          setTyped(event.target.value)
          setActive(-1)
          setOpen(true)
          onChange(event.target.value)
        }}
        onKeyDown={keyDown}
      />
      {/* Out of the field's place: a <label> around it would take a press on an option as a click on the field. */}
      {host !== null &&
        createPortal(
          <div ref={popup} popover="manual" className="select__list">
            {loader !== null && <Loader phase={loader} label={t.common.readingOptions} fit="menu" />}
            <ul ref={list} id={listId} role="listbox" className={mono ? 'select__options suggest__options--mono' : 'select__options'} aria-label={label}>
              {listed &&
                shown.map((option, index) => (
                  <li
                    key={option.value}
                    id={optionId(index)}
                    role="option"
                    className="select__option"
                    aria-selected={option.value === value}
                    data-active={index === active}
                    // The focus stays in the field, whose keys drive the list; not by `pointerdown`, as in `SelectOptions`.
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => point(index)}
                    onClick={() => pick(index)}
                  >
                    <span className="select__label">
                      {option.value}
                      {option.label !== undefined && option.label !== option.value && <span className="suggest__aside">{option.label}</span>}
                      {option.note !== undefined && <span className="select__reason">{option.note}</span>}
                    </span>
                    {option.mark}
                    {option.value === value && <CheckIcon />}
                  </li>
                ))}
            </ul>
          </div>,
          host,
        )}
    </>
  )
}
