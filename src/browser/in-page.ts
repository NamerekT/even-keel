/**
 * The code that runs inside pages, as text: esbuild and tsx put helpers of their own (`__name`) into a function, and a
 * serialized one then dies in the page.
 */

/** The code of a function that takes an element, as the library passes it one: a text it would only evaluate. */
export const functionOf = <T>(source: string) => new Function(`return ${source}`)() as (element: unknown, arg?: unknown) => T

const WALK = `
  const each = (root, take) => {
    for (const element of root.querySelectorAll('*')) {
      take(element)
      if (element.shadowRoot) each(element.shadowRoot, take)
    }
  }`

/** The mark of a password field: an attribute, since the code that sets and reads it runs in more than one world. */
export const PASSWORD = 'data-even-keel-password'

/** On a field for the length of one look at its own style: no cover of ours holds on such a one. */
const PEEK = 'data-even-keel-peek'

/**
 * The source of `isPassword(element)`: a field of type `password`, one named so by `autocomplete`, or one whose text the
 * page draws as dots (`data-secret` is Even Keel's own such field). Marks it: what was a password once stays one.
 */
export const IS_PASSWORD = `
  const dotted = (element) => {
    if (element.localName === 'input' && /^(submit|button|image|reset|checkbox|radio|file|color|range|hidden)$/.test(element.type)) return false
    const view = element.ownerDocument.defaultView
    const drawn = () => !!view && !/^(|none)$/.test(view.getComputedStyle(element).getPropertyValue('-webkit-text-security'))
    if (!drawn()) return false
    element.setAttribute('${PEEK}', '')
    const own = drawn()
    element.removeAttribute('${PEEK}')
    return own
  }
  const isPassword = (element) => {
    if (!element || (element.localName !== 'input' && element.localName !== 'textarea')) return false
    if (element.hasAttribute('${PASSWORD}')) return true
    if (!(element.type === 'password' || /current-password|new-password|one-time-code/.test(element.getAttribute('autocomplete') || '') || element.hasAttribute('data-secret') || dotted(element))) return false
    element.setAttribute('${PASSWORD}', '')
    return true
  }`

/**
 * Marks the password fields of a frame and gives their values, and whether the document is a new one. A marked field
 * stays marked after the page's "show password" turned it into a text field.
 */
export const COLLECT = `(() => {
  const seen = Symbol.for('even-keel.seen')
  const values = []
  ${WALK}
  ${IS_PASSWORD}
  each(document, (element) => {
    if (isPassword(element) && element.value) values.push(element.value)
  })
  const fresh = !document[seen]
  document[seen] = true
  return { values, fresh }
})()`

export interface Collected {
  values: string[]
  fresh: boolean
}

/** The document of a field a secret is to be typed into: `about:srcdoc` and a sandboxed frame have no origin of their own. */
export const FIELD_ORIGIN = `(element) => {
  const view = element.ownerDocument.defaultView
  return !view || view.origin === 'null' ? 'null' : view.location.origin
}`

/**
 * Types a kept secret (BTN-2210) in one go with the last look at the origin, with no key pressed: a key goes to whatever
 * has the focus by then. `null` — typed. The field is marked first, so that it is covered whatever its type.
 */
export const TYPE_SECRET = `(element, { origin, value }) => {
  const field = element.localName === 'label' && element.control ? element.control : element
  const view = field.ownerDocument.defaultView
  if (!view || view.location.origin !== origin) return 'moved'
  if (field.localName !== 'textarea' && field.localName !== 'input') return 'no field'
  if (field.disabled || field.readOnly) return 'closed'
  field.setAttribute('${PASSWORD}', '')
  field.focus()
  const before = field.value
  const set = Object.getOwnPropertyDescriptor(field.localName === 'input' ? view.HTMLInputElement.prototype : view.HTMLTextAreaElement.prototype, 'value').set
  set.call(field, value)
  if (field.value !== value) {
    set.call(field, before)
    return 'not taken'
  }
  field.dispatchEvent(new view.InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }))
  field.dispatchEvent(new view.Event('change', { bubbles: true }))
  return null
}`

/** Whether a secret can be typed into the element at all. */
export const IS_FIELD = `(element) => {
  const field = element.localName === 'label' && element.control ? element.control : element
  return field.localName === 'textarea' || (field.localName === 'input' && /^(text|password|email|tel|url|search|number)$/.test(field.type))
}`

/** The file field an element is or names; `null` — it is none. `origin` — of its document, which `about:blank` and `blob:` take from their maker. */
export const FILE_FIELD = `(element) => {
  const field = element.localName === 'label' && element.control ? element.control : element
  if (field.localName !== 'input' || field.type !== 'file') return null
  const view = field.ownerDocument.defaultView
  return { multiple: field.multiple, folder: field.webkitdirectory, disabled: field.disabled, accept: field.accept, origin: view ? view.origin : 'null' }
}`

export interface FileField {
  multiple: boolean
  folder: boolean
  disabled: boolean
  accept: string
  origin: string
}

/** What a browser does when the choice of a file is closed with nothing chosen. */
export const CANCEL_CHOICE = `(element) => void element.dispatchEvent(new Event('cancel', { bubbles: true }))`

/** What the frame shows a person: its text and the fields that are not covered, shadow trees too. */
export const SHOWN = `(() => {
  const shown = [document.body ? document.body.innerText : '']
  ${WALK}
  each(document, (element) => {
    if ((element.localName === 'input' || element.localName === 'textarea') && !element.hasAttribute('${PASSWORD}')) shown.push(element.value, element.placeholder)
    if (element.shadowRoot) for (const child of element.shadowRoot.children) shown.push(child.innerText || '')
  })
  return shown.join('\\n')
})()`

export const COVERED = 'data-even-keel-covered'

/** Before a shot: a password shown as text is drawn as dots (`COVER_STYLE`). */
export const COVER = `(() => {
  ${WALK}
  each(document, (element) => { if (element.hasAttribute('${PASSWORD}')) element.setAttribute('${COVERED}', '') })
})()`

export const UNCOVER = `(() => {
  ${WALK}
  each(document, (element) => element.removeAttribute('${COVERED}'))
})()`

const EVERY_FIELD = `input:not([${PEEK}]), textarea:not([${PEEK}])`

export const coverStyle = (blind: boolean) => `${blind ? EVERY_FIELD : `[${COVERED}]:not([${PEEK}])`} { -webkit-text-security: disc !important; }`

const HELD = 'data-even-keel-held'
const MOVED = 'data-even-keel-moved'
/** A fixed bar this close to the top or the bottom of the view belongs to that end of the page, px. */
const EDGE = 48

/**
 * Marks the element a picture is taken of (`own` — `it`) and what holds it (`over`): `MARK_BARS` leaves those where they
 * are. Run on the frame elements around it too, with `over`.
 */
export const HOLD = `(element, own) => {
  let mark = own
  for (let node = element; node; node = node.parentElement || node.getRootNode().host) {
    node.setAttribute('${HELD}', mark)
    mark = 'over'
  }
}`

/**
 * The bars that would lie over a picture taller than the view (BTN-2682): a sticky one goes back to its place in the page,
 * a fixed one at the top or the bottom of the view to the same end of the page. Marks them and gives the CSS that does it,
 * for the picture alone; `UNMARK_BARS` takes the marks away. Nothing is scrolled, so no script of the site answers it.
 */
export const MARK_BARS = `(() => {
  ${WALK}
  const page = document.scrollingElement || document.documentElement
  const view = page.clientHeight
  const below = Math.max(0, page.scrollHeight - view) - scrollY
  const up = (node) => node.parentElement || node.getRootNode().host
  const scrollerOf = (element) => {
    for (let node = up(element); node && node !== document.body && node !== document.documentElement; node = up(node)) {
      const { overflowX, overflowY } = getComputedStyle(node)
      if (/auto|scroll|hidden/.test(overflowX + ' ' + overflowY)) return node
    }
  }
  const moved = new Set()
  const rules = []
  const rule = (mark, css) => '[${MOVED}="' + mark + '"] { transition: none !important; ' + css + ' }'
  each(document, (element) => {
    if (element.hasAttribute('${HELD}')) return
    const style = getComputedStyle(element)
    if (style.position === 'sticky') {
      const scroller = scrollerOf(element)
      // In a box that scrolls by itself it stays as it is seen, unless the picture is of something inside that box.
      if (scroller && scroller.getAttribute('${HELD}') !== 'over') return
      element.setAttribute('${MOVED}', 'sticky')
    } else if (style.position === 'fixed' && element.offsetParent === null) {
      for (let node = up(element); node; node = up(node)) if (moved.has(node)) return
      const { top, bottom, height } = element.getBoundingClientRect()
      if (height === 0 || height > view / 2) return
      const shift = Math.round(top <= ${EDGE} ? -scrollY : bottom >= view - ${EDGE} ? below : 0)
      if (shift === 0) return
      element.setAttribute('${MOVED}', String(rules.length))
      moved.add(element)
      rules.push(rule(rules.length, 'transform: translateY(' + shift + 'px) ' + (style.transform === 'none' ? '' : style.transform) + ' !important;'))
    }
  })
  return [...rules, rule('sticky', 'position: relative !important; inset: auto !important;')].join('\\n')
})()`

export const UNMARK_BARS = `(() => {
  ${WALK}
  each(document, (element) => {
    element.removeAttribute('${HELD}')
    element.removeAttribute('${MOVED}')
  })
})()`

/** Every name a thing to press has, the visible text and the ones only a screen reader tells: a page may make them differ. */
const NAMES = `
  const BUTTONS = 'button, a[href], area[href], summary, input[type=submit], input[type=button], input[type=image], [role=button], [role=link], [role=menuitem], [role=option], [role=tab], [onclick]'
  const tidy = (value) => (typeof value === 'string' ? value.replace(/\\s+/g, ' ').trim() : '')
  const near = (element) => {
    for (let at = element; at; at = at.getRootNode() instanceof ShadowRoot ? at.getRootNode().host : null) {
      const found = at.closest(BUTTONS)
      if (found) return found
    }
    return null
  }
  const namesOf = (element) => {
    const labelled = (element.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => (id && element.getRootNode().getElementById ? element.getRootNode().getElementById(id) : null)).map((each) => (each ? each.textContent : '')).join(' ')
    const input = element.localName === 'input'
    const pictures = [...element.querySelectorAll('img[alt], svg title')].map((each) => each.getAttribute('alt') || each.textContent)
    const all = [input ? element.value || (element.type === 'submit' ? 'Submit' : '') : element.innerText, element.getAttribute('aria-label'), labelled, element.getAttribute('title'), element.getAttribute('alt'), ...pictures]
    // Not a Set: this runs among the page's globals, and a page may have taken the name.
    return all.map(tidy).filter((each, index, names) => each !== '' && names.indexOf(each) === index)
  }
  const sender = (form) => [...form.elements].find((each) => each.type === 'submit' || each.type === 'image') || form.querySelector('input[type=image]')
  const page = () => (self.origin && self.origin !== 'null' ? self.origin : location.href)`

/** What a click on the element presses: what is on top of its middle, when that is inside it. */
export const CLICKED = `(element) => {
  ${NAMES}
  const box = element.getBoundingClientRect()
  const top = element.getRootNode().elementFromPoint ? element.getRootNode().elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : null
  const hit = top && element.contains(top) ? top : element
  const label = hit.closest('label')
  return { names: namesOf(near(hit) || (label && label.control && near(label.control)) || hit), url: page() }
}`

/** What Enter (or Space) in the element presses: the element itself when it is a button, else the button its form is sent with. */
export const keyed = (enter: boolean) => `(element) => {
  ${NAMES}
  const text = element.isContentEditable || element.localName === 'textarea' || element.localName === 'select' || (element.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|color)$/.test(element.type))
  const button = text ? (${enter} && element.form ? sender(element.form) : null) : near(element) || (${enter} && element.form ? sender(element.form) : null)
  return { names: button ? namesOf(button) : [], url: page() }
}`

/** The same for the focused element of a frame; `null` — nothing in the frame has the focus. */
export const focused = (enter: boolean) => `(() => {
  let element = document.activeElement
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement
  if (!element || element === document.body || element.localName === 'iframe') return null
  return (${keyed(enter)})(element)
})()`

/**
 * The cover as a sheet of the page, for a picture the browser takes by itself. It goes by the mark itself, so a field
 * marked while it lies on is covered at once; the ones known by their attributes need no mark.
 */
const sheetStyle = (blind: boolean) =>
  `${blind ? EVERY_FIELD : `[${PASSWORD}]`}, [autocomplete*="current-password"], [autocomplete*="new-password"], [autocomplete*="one-time-code"] { -webkit-text-security: disc !important; }`

/** How often a video looks for a shadow tree attached to an element already on the page: no observer is told of one, ms. */
const SWEEP_MS = 100

/**
 * The cover for a video (a screencast), which has no style of its own to give. Lies until `UNCOVER_LIVE`, and marks the
 * password fields that come meanwhile, so that a "show password" leaves them covered.
 */
export const coverLive = (blind: boolean) => `(() => {
  const end = Symbol.for('even-keel.uncover')
  if (window[end]) window[end]()
  ${WALK}
  ${IS_PASSWORD}
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(${JSON.stringify(sheetStyle(blind))})
  // Not a Set: in the desktop app a frame of another site runs this among the page's globals.
  const roots = []
  const cover = (root) => {
    if (roots.includes(root)) return
    roots.push(root)
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    watcher.observe(root, { subtree: true, childList: true, attributeFilter: ['type', 'autocomplete', 'data-secret'], attributeOldValue: true })
  }
  const take = (element) => {
    isPassword(element)
    if (element.shadowRoot) cover(element.shadowRoot)
  }
  const watcher = new MutationObserver((records) => {
    for (const { type, target, attributeName, oldValue, addedNodes } of records) {
      if (type === 'attributes') {
        // Shown in the task it appeared in: only the record still tells what it was.
        if (attributeName === 'type' && /^password$/i.test(oldValue)) target.setAttribute('${PASSWORD}', '')
        else isPassword(target)
      } else for (const node of addedNodes) {
        if (node.nodeType !== 1) continue
        take(node)
        if (node.shadowRoot) each(node.shadowRoot, take)
        each(node, take)
      }
    }
  })
  cover(document)
  each(document, take)
  const sweep = setInterval(() => each(document, (element) => {
    const shadow = element.shadowRoot
    if (!shadow || roots.includes(shadow)) return
    cover(shadow)
    each(shadow, take)
  }), ${SWEEP_MS})
  window[end] = () => {
    clearInterval(sweep)
    watcher.disconnect()
    for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets].filter((other) => other !== sheet)
  }
})()`
export const UNCOVER_LIVE = `(() => { const end = window[Symbol.for('even-keel.uncover')]; if (end) end() })()`

/**
 * The cover for a picture of a view as it stands (`Tab.grabs`), answering once it is drawn so. A sheet of its own that
 * writes no attribute: a video of the same page may hold `coverLive` at this moment, and keeps it.
 */
export const coverGrab = (blind: boolean) => `(async () => {
  ${WALK}
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(${JSON.stringify(sheetStyle(blind))})
  const roots = [document]
  each(document, (element) => { if (element.shadowRoot) roots.push(element.shadowRoot) })
  for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
  window[Symbol.for('even-keel.ungrab')] = () => {
    for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets].filter((other) => other !== sheet)
  }
  // A page that draws nothing now is not waited for.
  await new Promise((done) => {
    setTimeout(done, 200)
    requestAnimationFrame(() => requestAnimationFrame(done))
  })
})()`
export const UNCOVER_GRAB = `(() => { const end = window[Symbol.for('even-keel.ungrab')]; if (end) end() })()`

/** How far the page is wider than its viewport, and the outermost element that sticks out; `null` — it does not scroll sideways. */
export const SIDEWAYS = `(() => {
  const root = document.documentElement
  const { overflowX } = getComputedStyle(root)
  const own = document.body ? getComputedStyle(document.body).overflowX : 'visible'
  const viewport = overflowX === 'visible' ? own : overflowX
  if (viewport === 'hidden' || viewport === 'clip' || root.scrollWidth <= root.clientWidth + 1) return null
  const out = [...document.querySelectorAll('body *')].find((each) => each.getBoundingClientRect().right + scrollX > root.clientWidth + 1 && each.checkVisibility())
  const name = out ? out.localName + (out.id ? '#' + out.id : '') + [...out.classList].slice(0, 2).map((each) => '.' + each).join('') : null
  return { width: root.scrollWidth, view: root.clientWidth, name }
})()`

export interface Sideways {
  width: number
  view: number
  name: string | null
}

/** Resolves once nothing was added, removed or switched in the document for `quietMs`, at `capMs` at the latest. */
export const quiet = (quietMs: number, capMs: number) => `new Promise((done) => {
  const end = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); done(true) }
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(end, ${quietMs}) })
  let timer = setTimeout(end, ${quietMs})
  const cap = setTimeout(end, ${capMs})
  observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'open', 'aria-expanded', 'aria-hidden', 'aria-checked', 'aria-selected', 'aria-busy'] })
})`

/** Whether the frame's visible text has `text`; case and runs of spaces aside. */
export const hasText = (text: string) => `(() => {
  const tidy = (value) => value.replace(/\\s+/g, ' ').toLowerCase()
  return tidy(document.body ? document.body.innerText : '').includes(tidy(${JSON.stringify(text)}))
})()`

export const scrollPage = (to: 'down' | 'up' | 'top' | 'bottom') =>
  ({
    down: 'window.scrollBy(0, window.innerHeight * 0.8)',
    up: 'window.scrollBy(0, -window.innerHeight * 0.8)',
    top: 'window.scrollTo(0, 0)',
    bottom: 'window.scrollTo(0, document.documentElement.scrollHeight)',
  })[to]
