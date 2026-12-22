/**
 * The code that runs inside pages, as text: esbuild and tsx put helpers of their own (`__name`) into a function, and a
 * serialized one then dies in the page.
 */

const WALK = `
  const each = (root, take) => {
    for (const element of root.querySelectorAll('*')) {
      take(element)
      if (element.shadowRoot) each(element.shadowRoot, take)
    }
  }`

/**
 * Marks the password fields of a frame and gives their values, and whether the document is a new one. A marked field
 * stays marked after the page's "show password" turned it into a text field.
 */
export const COLLECT = `(() => {
  const mark = Symbol.for('even-keel.password')
  const seen = Symbol.for('even-keel.seen')
  const values = []
  ${WALK}
  each(document, (element) => {
    if (element.localName !== 'input' && element.localName !== 'textarea') return
    if (element.type === 'password' || /current-password|new-password|one-time-code/.test(element.getAttribute('autocomplete') || '')) element[mark] = true
    if (element[mark] && element.value) values.push(element.value)
  })
  const fresh = !document[seen]
  document[seen] = true
  return { values, fresh }
})()`

export interface Collected {
  values: string[]
  fresh: boolean
}

export const COVERED = 'data-even-keel-covered'

/** Before a shot: a password shown as text is drawn as dots (`COVER_STYLE`). */
export const COVER = `(() => {
  const mark = Symbol.for('even-keel.password')
  ${WALK}
  each(document, (element) => { if (element[mark]) element.setAttribute('${COVERED}', '') })
})()`

export const UNCOVER = `(() => {
  ${WALK}
  each(document, (element) => element.removeAttribute('${COVERED}'))
})()`

export const coverStyle = (blind: boolean) => `${blind ? 'input, textarea' : `[${COVERED}]`} { -webkit-text-security: disc !important; }`

/**
 * The same cover for a picture the browser takes by itself (a screencast), which has no style of its own to give. Run in
 * a document that only opens it also covers the fields known by their attributes: nobody has marked them yet.
 */
export const coverLive = (blind: boolean) => `(() => {
  const mark = Symbol.for('even-keel.password')
  ${WALK}
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(${JSON.stringify(`${coverStyle(blind)} [autocomplete*="current-password"], [autocomplete*="new-password"], [autocomplete*="one-time-code"] { -webkit-text-security: disc !important; }`)})
  const roots = [document]
  each(document, (element) => {
    if (element[mark]) element.setAttribute('${COVERED}', '')
    if (element.shadowRoot) roots.push(element.shadowRoot)
  })
  for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
  window[Symbol.for('even-keel.uncover')] = () => {
    for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets].filter((other) => other !== sheet)
    each(document, (element) => element.removeAttribute('${COVERED}'))
  }
})()`
export const UNCOVER_LIVE = `(() => { const end = window[Symbol.for('even-keel.uncover')]; if (end) end() })()`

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
