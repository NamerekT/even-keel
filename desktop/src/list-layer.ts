import { OFFERS, PICK, SUGGESTED } from '../../src/browser/person-page.js'

/** A frame asks to draw the suggestions of its field (`true`) or has left the field; the answer — whether it may show them. */
export const LIST_ASK = 'site:list'
/** The tab is no longer the person's: the frames close their lists. */
export const LIST_CLOSE = 'site:list-close'

const MAX_HEIGHT = 300

const SHEET = `
  [role=listbox] { position: relative; box-sizing: border-box; overflow: auto; padding: 4px 0; border: 1px solid GrayText; border-radius: 6px;
    background: Canvas; color: CanvasText; box-shadow: 0 6px 20px rgb(0 0 0 / 0.35); font: 13px/1.4 system-ui, sans-serif; cursor: default; user-select: none; }
  [role=option] { display: flex; justify-content: space-between; gap: 16px; padding: 5px 10px; white-space: nowrap; font-weight: 600; }
  [role=option] span + span { overflow: hidden; text-overflow: ellipsis; font-weight: 400; opacity: 0.7; }
  [role=option][aria-selected=true] { background: Highlight; color: HighlightText; }
`

/** The looks of the element the list hangs on: the site's own styles must not move it. */
const HOST = {
  all: 'initial', position: 'fixed', inset: 'auto', margin: '0', padding: '0', border: '0', width: 'max-content', height: 'auto', overflow: 'visible', background: 'transparent', 'color-scheme': 'light dark', display: 'block',
}

/**
 * The preload of every page and frame of a site that draws the suggestions of a field with a `<datalist>` (BTN-2634).
 * Electron draws them in the window that owns the page and forgets where the tab stands in it, so the app takes the
 * window away for the time (`SiteTab`) and they are drawn here, by the rules of the watched tab (`Picker`, `OFFERS`).
 * A text as `mark-layer.ts` is, and written to a file: a sandboxed preload can load no module of ours.
 */
export const listLayer = (): string => `(() => {
  const { ipcRenderer } = require('electron')
  const offersOf = ${OFFERS}
  const pickInto = ${PICK}

  /** The field whose suggestions the person asked for. */
  let field = null
  /** An answer to an older question than this is dropped. */
  let question = 0
  let silenced = false
  let host = null
  let list = null
  let root = null
  let options = []
  let active = -1
  let frame = 0
  let watched = null
  let stale = false
  let placed = ''
  const observer = new MutationObserver(() => (stale = true))

  const suggests = (element) => !!element && element.localName === 'input' && !!element.list && ${SUGGESTED}.test(element.type) && !element.multiple && !element.readOnly && !element.disabled
  const open = () => host !== null && host.isConnected
  const tell = (on) => {
    silenced = on
    return ipcRenderer.invoke(${JSON.stringify(LIST_ASK)}, on).catch(() => false)
  }
  const style = (element, styles) => {
    for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, 'important')
  }

  const make = () => {
    if (host !== null) return
    host = document.createElement('div')
    host.setAttribute('popover', 'manual')
    style(host, ${JSON.stringify(HOST)})
    root = host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(${JSON.stringify(SHEET)})
    root.adoptedStyleSheets = [sheet]
    list = document.createElement('div')
    list.setAttribute('role', 'listbox')
    root.append(list)
  }

  /** Inside the dialog or the popover of the field: outside a modal one nothing takes a press, and a press outside an open one closes it. */
  const holder = (element) => {
    for (let each = element; each; each = each.parentElement || each.getRootNode().host) {
      if ((each.localName === 'dialog' && each.open) || each.matches(':popover-open')) return each
    }
    return document.documentElement
  }

  const hide = () => {
    if (host !== null) host.remove()
    active = -1
  }

  const close = () => {
    field = null
    watched = null
    cancelAnimationFrame(frame)
    observer.disconnect()
    hide()
  }

  /** The person has sent it away: a question on its way brings it back no more. */
  const dismiss = () => {
    question++
    close()
  }

  const place = () => {
    const box = field.getBoundingClientRect()
    const now = [box.x, box.y, box.width, box.height, innerWidth, innerHeight].join()
    if (now === placed) return
    placed = now
    const width = document.documentElement.clientWidth || innerWidth
    const below = innerHeight - box.bottom - 2
    const above = box.top - 2
    style(list, { 'max-height': 'none', 'min-width': box.width + 'px', 'max-width': width + 'px' })
    const wanted = Math.min(list.offsetHeight, ${MAX_HEIGHT})
    const up = below < wanted && above > below
    const height = Math.max(0, Math.min(wanted, up ? above : below))
    style(list, { 'max-height': height + 'px' })
    style(host, { left: Math.max(0, Math.min(box.left, width - list.offsetWidth)) + 'px', top: (up ? box.top - height : box.bottom) + 'px' })
  }

  const watch = () => {
    observer.disconnect()
    watched = field.list
    if (watched) observer.observe(watched, { subtree: true, childList: true, characterData: true, attributes: true })
  }

  const render = () => {
    stale = false
    if (field.list !== watched) watch()
    options = offersOf(field).options
    // It stays asked for: a page may still be fetching its suggestions.
    if (options.length === 0) return hide()
    make()
    list.replaceChildren(...options.map((offer) => {
      const row = document.createElement('div')
      row.setAttribute('role', 'option')
      for (const text of offer.note === undefined ? [offer.label] : [offer.label, offer.note]) {
        const part = document.createElement('span')
        part.textContent = text
        row.append(part)
      }
      return row
    }))
    active = -1
    const into = holder(field)
    if (host.parentNode !== into) into.append(host)
    if (!host.matches(':popover-open')) host.showPopover()
    list.scrollTop = 0
    placed = ''
    place()
  }

  /** Follows the field: the page may scroll it, change its list or take it away. */
  const step = () => {
    frame = requestAnimationFrame(step)
    if (!field.isConnected || !suggests(field)) return close()
    const box = field.getBoundingClientRect()
    if (box.width === 0 || box.bottom <= 0 || box.top >= innerHeight) return close()
    if (stale || field.list !== watched) render()
    else if (open()) place()
  }

  const ask = (element) => {
    // Open already: it narrows with the letter, not after the answer.
    if (field === element) render()
    const mine = ++question
    tell(true).then((person) => {
      if (mine !== question) return
      if (!person || element.getRootNode().activeElement !== element) return close()
      if (field === element) return
      close()
      field = element
      render()
      frame = requestAnimationFrame(step)
    })
  }

  const mark = (index) => {
    const rows = list.children
    if (rows[active]) rows[active].removeAttribute('aria-selected')
    active = index
    const row = rows[index]
    if (!row) return
    row.setAttribute('aria-selected', 'true')
    // Not \`scrollIntoView\`: it would scroll the page as well.
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }

  const choose = (index) => {
    const offer = options[index]
    const element = field
    dismiss()
    if (offer) pickInto(element, offer.value)
  }

  const rowAt = (event) => {
    const found = root.elementFromPoint(event.clientX, event.clientY)
    const row = found && found.closest('[role=option]')
    return row ? Array.prototype.indexOf.call(list.children, row) : -1
  }

  // On the window, at capture, and before any script of the site: what is for the list never reaches the site.
  const on = (type, listener) => addEventListener(type, listener, true)
  const ours = (event) => host !== null && event.composedPath().includes(host)
  const target = (event) => event.composedPath()[0]
  const take = (event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  ipcRenderer.on(${JSON.stringify(LIST_CLOSE)}, dismiss)

  on('focusin', (event) => {
    if (suggests(target(event))) tell(true)
  })
  on('focusout', (event) => {
    if (target(event) === field) close()
    if (silenced) tell(false)
  })
  on('input', (event) => {
    const element = target(event)
    if (event.isTrusted && suggests(element)) ask(element)
  })
  on('keydown', (event) => {
    const element = target(event)
    if (!event.isTrusted || event.isComposing || !suggests(element)) return
    const { key } = event
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey
    const shown = element === field && open()
    const arrow = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
    if (shown && arrow !== 0 && plain && !event.shiftKey) {
      take(event)
      const count = options.length
      return mark(active === -1 && arrow === -1 ? count - 1 : (active + arrow + count) % count)
    }
    if (shown && key === 'Enter' && active !== -1) {
      take(event)
      return choose(active)
    }
    if (shown && key === 'Escape') {
      take(event)
      return dismiss()
    }
    if (key === 'Escape' || key === 'Enter' || key === 'Tab') return dismiss()
    // Before the key's own work: a view moved meanwhile has its window back.
    tell(true)
    if (arrow !== 0 && plain) ask(element)
  })
  on('pointerdown', (event) => {
    if (ours(event)) return event.stopImmediatePropagation()
    const element = target(event)
    if (event.isTrusted && event.button === 0 && suggests(element)) ask(element)
    else dismiss()
  })
  on('mousedown', (event) => {
    if (!ours(event)) return
    event.stopImmediatePropagation()
    // The field keeps the focus; a press on the scroll bar moves none, and would not drag it if prevented.
    const box = list.getBoundingClientRect()
    if (event.clientX < box.left + list.clientLeft + list.clientWidth) event.preventDefault()
  })
  on('pointermove', (event) => {
    if (!ours(event)) return
    const index = rowAt(event)
    if (index !== -1 && index !== active) mark(index)
  })
  on('click', (event) => {
    if (!ours(event)) return
    take(event)
    const index = rowAt(event)
    if (index !== -1) choose(index)
  })
  on('contextmenu', (event) => {
    if (ours(event)) take(event)
  })
  for (const type of ['pointerup', 'mouseup', 'dblclick', 'auxclick']) on(type, (event) => ours(event) && event.stopImmediatePropagation())
})()
`
