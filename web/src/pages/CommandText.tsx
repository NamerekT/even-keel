import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type Ref } from 'react'
import { language, t } from '../i18n/index.js'
import { isNarrow } from '../layout/useNarrow.js'
import { centreCaret } from './caretScroll.js'
import { ghostOf, matchingItems, menuQuery, snappedSelection, tokenCut, typedItem, withCommand, type MenuItem } from './chatCommands.js'
import { withQuote } from './chatQuote.js'
import { useCaretInSight } from './useCaretInSight.js'
import type { ChatMenu } from './useChatMenu.js'
import { KEYBOARD_SETTLE_MS } from './useChatViewport.js'
import './chatCommands.css'

interface Props {
  value: string
  onChange: (text: string) => void
  rows: number
  disabled: boolean
  placeholder: string
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void
  /** Keys the commands menu did not take. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  handle?: Ref<CommandTextHandle>
  /** What the `/` menu offers (`useChatMenu`); `null` — no menu, no command colouring. */
  menu: ChatMenu | null
}

/** What the composer calls on the field. */
export interface CommandTextHandle {
  /** The slash button: an empty field gets a `/` and the commands menu opens. */
  startCommand: () => void
  focus: () => void
  /** A message went out: on a phone the field lets the focus go, so the keyboard folds and the feed shows whole (BTN-1701). */
  sent: () => void
  /** "Reply" on text of the feed (BTN-2028): its Markdown quote goes in at the field's last caret, the end before any. */
  quote: (block: string) => void
}

/** Where a popover over the field stands, in the field's own coordinates. */
interface Spot {
  left: number
  bottom: number
}

/**
 * The chat's text field with its commands (BTN-557): a `/` at the start opens the menu, a picked command only goes into
 * the field, and a command there is drawn as one coloured piece with what may follow it muted. The colour comes from a
 * copy of the text behind the field, whose own text goes transparent while a command is in it.
 */
export function CommandText({ value, onChange, rows, disabled, placeholder, onPaste, onKeyDown, handle, menu }: Props) {
  const field = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const token = useRef<HTMLSpanElement>(null)
  const caret = useRef<number | null>(null)
  const caretPlaced = useRef(false)
  const menuId = useId()
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [pointed, setPointed] = useState<{ name: string; top: number } | null>(null)
  const [tokenSpot, setTokenSpot] = useState<Spot | null>(null)

  const items = menu?.items ?? []
  const query = menu === null ? null : menuQuery(value)
  const options = query === null ? [] : matchingItems(query.typed, items, query.sigil)
  const open = focused && !disabled && options.length > 0 && dismissed !== value
  const chosen = Math.min(active, options.length - 1)
  const typed = menu === null ? null : typedItem(value, items)
  const ghost = menu === null ? null : ghostOf(value, language, items)

  // The session's part of the menu follows the configuration and the packages: it is read again each time the menu opens.
  const asking = query !== null
  useEffect(() => {
    if (asking) menu?.refresh()
  }, [asking])

  useLayoutEffect(() => {
    if (caret.current === null || area.current === null) return
    area.current.setSelectionRange(caret.current, caret.current)
    caret.current = null
    if (holding.current.length > 0) toCaret()
  }, [value])

  // After a quote the field keeps its scroll at the caret while a phone's keyboard comes up and the field changes its
  // height, until the reader types, scrolls or taps in it (BTN-2125).
  const holding = useRef<ReturnType<typeof setTimeout>[]>([])
  const letGo = () => holding.current.splice(0).forEach(clearTimeout)
  const toCaret = () => {
    const box = area.current
    if (box !== null && document.activeElement === box) centreCaret(box)
  }
  const holdCaret = () => {
    letGo()
    toCaret()
    holding.current = KEYBOARD_SETTLE_MS.map((ms) => setTimeout(toCaret, ms))
  }
  useEffect(() => letGo, [])

  const change = (text: string, at: number | null = null) => {
    letGo()
    caret.current = at
    setActive(0)
    setPointed(null)
    onChange(text)
  }
  useImperativeHandle(handle, () => ({
    startCommand: () => {
      setDismissed(null)
      change('/', 1)
      area.current?.focus()
    },
    focus: () => area.current?.focus({ preventScroll: true }),
    sent: () => {
      if (isNarrow()) area.current?.blur()
    },
    quote: (block) => {
      const box = area.current
      // A textarea keeps its caret after a blur: the selection in the feed took the focus, not the caret.
      const at = box !== null && caretPlaced.current ? Math.min(box.selectionEnd, value.length) : value.length
      const next = withQuote(value, at, block)
      if (box === null || disabled || !typedIn(box, value, next.text)) {
        change(next.text, next.caret)
        if (!disabled) box?.focus()
      } else {
        box.setSelectionRange(next.caret, next.caret)
      }
      holdCaret()
    },
  }))
  useCaretInSight(area)
  // On a phone the tap that focuses a folded draft puts the caret at its end, not where the finger met the one visible
  // line; later taps place it as usual (BTN-1701). The browser places the caret after `focus`, so this waits for the click.
  const tapFocus = useRef(false)
  const toEnd = () => {
    const box = area.current
    if (box === null || document.activeElement !== box) return
    box.setSelectionRange(box.value.length, box.value.length)
    box.scrollTop = box.scrollHeight
  }
  const pick = (item: MenuItem) => {
    const text = withCommand(value, item.name, item.sigil)
    change(text, text.length)
    area.current?.focus()
  }

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    letGo()
    const native = event.nativeEvent
    if (open && !native.isComposing) {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (step !== 0) {
        setActive((chosen + step + options.length) % options.length)
      } else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        pick(options[chosen]!)
      } else if (event.key === 'Escape') {
        setDismissed(value)
      } else {
        onKeyDown(event)
        return
      }
      event.preventDefault()
      return
    }
    const box = event.currentTarget
    const cut = box.selectionStart === box.selectionEnd ? tokenCut(value, box.selectionStart, event.key, items) : null
    if (cut !== null) {
      event.preventDefault()
      change(cut.text, cut.caret)
      return
    }
    onKeyDown(event)
  }

  // A pointer over the command lights it up and shows its card; the field above it takes the pointer, so the spot is
  // measured on the copy behind it.
  const pointAt = (x: number, y: number) => {
    const rect = token.current?.getBoundingClientRect()
    const box = field.current?.getBoundingClientRect()
    const inside = rect !== undefined && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    setTokenSpot(inside && box !== undefined ? { left: rect.left - box.left, bottom: box.bottom - rect.top + 6 } : null)
  }

  // The tip stands at its row, but never lower than the menu's bottom edge: the field sits at the window's bottom.
  useLayoutEffect(() => {
    const box = tip.current
    const menu = box?.parentElement
    if (!box || !menu) return
    if (window.matchMedia('(max-width: 760px)').matches) {
      box.style.top = ''
      return
    }
    const room = menu.clientHeight - box.offsetHeight - 4
    box.style.top = `${Math.max(0, Math.min(pointed?.top ?? 0, room))}px`
  }, [pointed])

  const marked = typed !== null
  const head = typed === null ? '' : value.slice(0, typed.start)
  const name = typed === null ? '' : value.slice(typed.start, typed.end)
  const rest = typed === null ? value : value.slice(typed.end)
  const pointedCommand = pointed === null ? undefined : options.find((each) => each.name === pointed.name)
  const grouped = new Set(options.map((each) => each.group)).size > 1

  return (
    <div ref={field} className={`chat__field${marked ? ' chat__field--marked' : ''}${value === '' ? ' chat__field--empty' : ''}`}>
      {/* Not the textarea's placeholder: Safari on iOS neither grows the field by it nor clips it (BTN-1894). */}
      {value === '' && (
        <div className="chat__placeholder" aria-hidden>
          {placeholder}
        </div>
      )}
      {(marked || ghost !== null) && (
        <div ref={mirror} className="chat__mirror" aria-hidden>
          {head}
          {typed !== null && (
            <span ref={token} className={`chat__command${tokenSpot !== null ? ' chat__command--hover' : ''}`}>
              {name}
            </span>
          )}
          {rest}
          {ghost !== null && (
            <span className="chat__ghost">
              {ghost.gap ? ' ' : ''}
              {ghost.kind === 'filter' ? t.session.chat.commands.filter : ghost.text}
            </span>
          )}
          {value.endsWith('\n') && ghost === null ? '​' : ''}
        </div>
      )}
      <textarea
        ref={area}
        className="chat__text"
        rows={rows}
        value={value}
        disabled={disabled}
        aria-placeholder={placeholder}
        role={open ? 'combobox' : undefined}
        aria-expanded={open ? true : undefined}
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={open ? `${menuId}-${chosen}` : undefined}
        onChange={(event) => change(event.target.value)}
        onPaste={onPaste}
        onKeyDown={keyDown}
        onFocus={() => {
          caretPlaced.current = true
          setFocused(true)
        }}
        onWheel={letGo}
        onPointerDown={(event) => {
          letGo()
          tapFocus.current = isNarrow() && document.activeElement !== event.currentTarget
        }}
        onClick={() => {
          if (!tapFocus.current) return
          tapFocus.current = false
          toEnd()
          requestAnimationFrame(toEnd)
        }}
        onBlur={(event) => {
          if (isNarrow()) event.currentTarget.scrollTop = 0
          setFocused(false)
          setTokenSpot(null)
        }}
        onScroll={(event) => {
          if (mirror.current !== null) mirror.current.scrollTop = event.currentTarget.scrollTop
        }}
        onSelect={(event) => {
          const box = event.currentTarget
          const snapped = snappedSelection(value, box.selectionStart, box.selectionEnd, items)
          if (snapped !== null) box.setSelectionRange(...snapped)
        }}
        onMouseMove={(event) => (marked ? pointAt(event.clientX, event.clientY) : undefined)}
        onMouseLeave={() => setTokenSpot(null)}
      />
      {open && (
        <div className="chat__commands">
          <ul id={menuId} className="chat__commands-list" role="listbox" aria-label={t.session.chat.commands.menu} onMouseLeave={() => setPointed(null)}>
            {options.map((command, index) => [
              grouped && options[index - 1]?.group !== command.group && (
                <li key={`group-${command.group}`} role="presentation" className="chat__commands-group">
                  {t.session.chat.commands.groups[command.group]}
                </li>
              ),
              <li
                key={command.name}
                id={`${menuId}-${index}`}
                role="option"
                aria-selected={index === chosen}
                className={`chat__commands-item${index === chosen ? ' chat__commands-item--active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={(event) => {
                  setActive(index)
                  setPointed({ name: command.name, top: event.currentTarget.offsetTop - (event.currentTarget.parentElement?.scrollTop ?? 0) })
                }}
                onClick={() => pick(command)}
              >
                {command.name}
              </li>,
            ])}
          </ul>
          {pointedCommand !== undefined && pointedCommand.description !== '' && (
            <div ref={tip} className="chat__commands-tip" style={{ '--row-top': `${pointed!.top}px` } as CSSProperties} role="tooltip">
              {pointedCommand.description}
            </div>
          )}
        </div>
      )}
      {typed !== null && tokenSpot !== null && (
        <div className="chat__command-card" style={{ left: tokenSpot.left, bottom: tokenSpot.bottom }} role="tooltip">
          <span className="chat__command-card-name">{typed.item.sigil}{typed.item.name}</span>
          {typed.item.description !== '' && <span>{typed.item.description}</span>}
        </div>
      )}
    </div>
  )
}

/**
 * Types the change from `now` to `next` into the field as the browser's own edit, so one Ctrl+Z takes it back whole;
 * `false` — the browser took none of it.
 */
function typedIn(box: HTMLTextAreaElement, now: string, next: string): boolean {
  let start = 0
  while (start < now.length && now[start] === next[start]) start += 1
  let end = 0
  while (end < now.length - start && end < next.length - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end += 1
  box.focus()
  box.setSelectionRange(start, now.length - end)
  const typed = typeof document.execCommand === 'function' && document.execCommand('insertText', false, next.slice(start, next.length - end))
  return typed && box.value === next
}
