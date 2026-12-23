import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { PagePicker } from '../../../src/browser/live.js'
import { t } from '../i18n/index.js'
import { CheckIcon } from '../ui/icons.js'
import { keepBeside } from '../ui/keepBeside.js'
import { fromLayerAbove } from '../ui/layers.js'
import { revealOption } from '../ui/listReading.js'
import { place } from '../ui/Select.js'
import { matchOf, stepOf } from '../ui/selectKeys.js'
import '../ui/select.css'

const TYPING_MS = 500

/** Where the page's field is on its picture. */
export const fieldAt = (box: PagePicker['box'], fit: number): CSSProperties => ({ left: box.x * fit, top: box.y * fit, width: box.width * fit, height: box.height * fit })

/** Opens a list at the page's field until the returned function is called; a press beside both the list and `own` closes it. */
export function openAtField(popup: HTMLElement, field: HTMLElement, close: () => void, own: Element | null = null): () => void {
  popup.showPopover()
  const stand = () => place(popup, field.getBoundingClientRect())
  stand()
  const away = ({ target }: Event) => {
    if (!(target instanceof Node && (popup.contains(target) || own?.contains(target) === true)) && !fromLayerAbove(field, target)) close()
  }
  document.addEventListener('pointerdown', away)
  const leave = keepBeside(field, popup, stand, close)
  return () => {
    document.removeEventListener('pointerdown', away)
    leave()
    if (popup.matches(':popover-open')) popup.hidePopover()
  }
}

interface ListProps {
  picker: PagePicker
  /** How much smaller the picture is than the page. */
  fit: number
  /** `null` — closed with nothing picked. */
  onPick: (value: string | null) => void
  /** The keyboard was the list's: it goes back to the page. */
  onClosed: () => void
}

/**
 * The open list of the page's `<select>` (BTN-2316): the browser draws it in a window of its own, which is not in the
 * picture, so it is drawn here, at the field itself. Keys as in `Select`.
 */
export function PageList({ picker, fit, onPick, onClosed }: ListProps) {
  const { options, value, box, name } = picker
  const anchor = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState(() => options.findIndex((option) => option.value === value))
  // The machine is told, and its answer takes a moment: the list is gone at once.
  const [open, setOpen] = useState(true)
  const typed = useRef({ text: '', at: -Infinity })
  const pointed = useRef(false)
  const does = useRef({ onPick, onClosed })
  does.current = { onPick, onClosed }

  // Before the list leaves the page: the focus would fall to the body with it.
  const giveBack = () => {
    if (popup.current?.contains(document.activeElement) === true) does.current.onClosed()
  }
  const answer = (picked: string | null) => {
    giveBack()
    setOpen(false)
    does.current.onPick(picked)
  }

  useLayoutEffect(() => {
    const element = popup.current
    const owner = anchor.current
    if (!open || element === null || owner === null) return
    const leave = openAtField(element, owner, () => answer(null))
    list.current?.focus({ preventScroll: true })
    return leave
  }, [open, box.x, box.y, box.width, box.height, fit])
  useLayoutEffect(() => giveBack, [])

  useEffect(() => {
    const byPointer = pointed.current
    pointed.current = false
    const option = list.current?.querySelectorAll<HTMLElement>('[role="option"]')[active]
    if (option !== undefined && !byPointer) revealOption(list.current!, option)
  }, [active])

  const pick = (index: number) => {
    const option = options[index]
    if (option !== undefined && !option.off) answer(option.value)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event
    // Neither the chat's keys nor the panel's Escape while the list is open.
    event.stopPropagation()
    if (event.ctrlKey || event.metaKey) return
    const typing = event.timeStamp - typed.current.at < TYPING_MS && typed.current.text !== ''
    const step = stepOf(key, active, options.length)
    if (key === 'Escape' || key === 'Tab') answer(null)
    else if (key === 'Enter' || (key === ' ' && !typing)) pick(active)
    else if (step !== undefined) setActive(step)
    else if (key.length === 1) {
      typed.current = { text: typing ? typed.current.text + key : key, at: event.timeStamp }
      const match = matchOf(options.map((option) => option.label), typed.current.text, Math.max(active, 0))
      if (match >= 0) setActive(match)
    } else return
    event.preventDefault()
  }

  const optionId = (index: number) => `${picker.id}-${index}`
  return (
    <>
      <div ref={anchor} className="live-picture__field" style={fieldAt(box, fit)} />
      {open && (
        <div ref={popup} popover="manual" className="select__list">
          <ul
            ref={list}
            role="listbox"
            tabIndex={-1}
            className="select__options live-list"
            aria-label={name ?? t.session.chat.live.picker.of.select}
            aria-activedescendant={active >= 0 ? optionId(active) : undefined}
            onKeyDown={onKeyDown}
          >
            {options.map((option, index) => (
              <Fragment key={option.value}>
                {option.group !== null && option.group !== options[index - 1]?.group && (
                  <li role="presentation" className="select__group">
                    {option.group}
                  </li>
                )}
                <li
                  id={optionId(index)}
                  role="option"
                  className="select__option"
                  aria-selected={option.value === value}
                  aria-disabled={option.off || undefined}
                  data-active={index === active}
                  onPointerMove={() => {
                    if (index === active) return
                    pointed.current = true
                    setActive(index)
                  }}
                  onClick={() => pick(index)}
                >
                  <span className="select__label">{option.label}</span>
                  {option.value === value && <CheckIcon />}
                </li>
              </Fragment>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

/** The page's field of a date, a time or a colour with its window open: the same field here, whose window is the person's own browser's. */
export function FieldCard({ picker, onPick }: { picker: PagePicker; onPick: (value: string | null) => void }) {
  const words = t.session.chat.live.picker
  const field = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(picker.value)
  const [sent, setSent] = useState(false)
  const title = picker.name ?? words.of[picker.type]
  const answer = (picked: string | null) => {
    setSent(true)
    onPick(picked)
  }
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    try {
      field.current?.showPicker()
    } catch {
      // The press on the page was too long ago for the browser: the field opens it by a press of its own.
    }
  }, [])
  return (
    <form
      className={`permission${sent ? ' permission--off' : ''}`}
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        answer(value)
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Escape') return
        event.preventDefault()
        answer(null)
      }}
    >
      <div className="permission__head">{title}</div>
      <input
        ref={field}
        className="settings__text live-field"
        type={picker.type}
        aria-label={title}
        value={value}
        min={picker.min || undefined}
        max={picker.max || undefined}
        step={picker.step || undefined}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="permission__actions">
        <button type="button" className="button" disabled={sent} onClick={() => answer(null)}>
          {t.common.cancel}
        </button>
        <button type="submit" className="button button--primary" disabled={sent}>
          {words.pick}
        </button>
      </div>
    </form>
  )
}
