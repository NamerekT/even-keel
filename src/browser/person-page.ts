/** What is read in a page about a person's input and the agent's cursor, as text for the reason of `in-page.ts`. */

/** The names of an element for a person and for the agent: never what a field holds. */
export const NAMED = `
  const MARK = Symbol.for('even-keel.password')
  const tidy = (value) => (typeof value === 'string' ? value.replace(/\\s+/g, ' ').trim() : '')
  const isField = (element) => element.isContentEditable || element.localName === 'textarea' || element.localName === 'select' || (element.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|color|range)$/.test(element.type))
  const mark = (element) => {
    if (element.localName === 'input' && (element.type === 'password' || /current-password|new-password|one-time-code/.test(element.getAttribute('autocomplete') || ''))) element[MARK] = true
  }
  const labelsOf = (element) => {
    const root = element.getRootNode()
    const by = (element.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => (id && root.getElementById ? root.getElementById(id) : null)).map((each) => (each && !isField(each) ? each.textContent : ''))
    const own = element.labels ? [...element.labels].map((label) => [...label.childNodes].filter((each) => !(each.contains && each.contains(element))).map((each) => each.textContent).join(' ')) : []
    return [element.getAttribute('aria-label'), by.join(' '), own.join(' ')]
  }
  const nameOf = (element) => {
    if (isField(element)) return [...labelsOf(element), element.getAttribute('placeholder'), element.getAttribute('title'), element.getAttribute('name')].map(tidy).find((each) => each !== '') || null
    const input = element.localName === 'input'
    const value = input && /^(submit|button|reset)$/.test(element.type) ? element.value || (element.type === 'submit' ? 'Submit' : '') : ''
    const picture = element.querySelector('img[alt], svg title')
    const holds = element.querySelector('input, textarea, select, [contenteditable]') !== null
    return [value, input || holds ? '' : element.innerText, ...labelsOf(element), element.getAttribute('title'), element.getAttribute('alt'), picture && (picture.getAttribute('alt') || picture.textContent), element.getAttribute('name')].map(tidy).find((each) => each !== '') || null
  }
  const PRESSED = 'button, a[href], area[href], summary, input, select, textarea, [role=button], [role=link], [role=menuitem], [role=option], [role=tab], [role=checkbox], [role=switch], [onclick]'
  const pressedAt = (element) => {
    for (let at = element; at; at = at.getRootNode() instanceof ShadowRoot ? at.getRootNode().host : null) {
      if (at.isContentEditable) return at
      const found = at.closest(PRESSED)
      if (found) return found
      const label = at.closest('label')
      if (label && label.control) return label.control
    }
    return null
  }`

export interface Touched {
  name: string | null
  field: boolean
}

/** What is under a point of the page, asked in the main frame: the frame of another site inside it says nothing of itself. */
export const TOUCHED = ({ x, y }: { x: number; y: number }) => `(() => {
  ${NAMED}
  let [x, y, root] = [${x}, ${y}, document]
  let element = null
  for (;;) {
    const next = root.elementFromPoint(x, y)
    if (!next || next === element) break
    element = next
    if (next.shadowRoot) root = next.shadowRoot
    else if (next.localName === 'iframe' && next.contentDocument) {
      const box = next.getBoundingClientRect()
      x -= box.x + next.clientLeft
      y -= box.y + next.clientTop
      root = next.contentDocument
    } else break
  }
  if (!element) return null
  const pressed = pressedAt(element)
  if (pressed) return { name: nameOf(pressed), field: isField(pressed) }
  const text = tidy(element.innerText)
  return { name: text !== '' && text.length <= 60 && !element.querySelector('input, textarea, select') ? text : null, field: false }
})()`

/** The field with the focus in a frame, marked as a password while it still looks like one; `null` — the focus is not in a field of it. */
export const FOCUSED = `(() => {
  ${NAMED}
  let element = document.activeElement
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement
  if (!element || element === document.body || element.localName === 'iframe' || !isField(element)) return null
  mark(element)
  return { name: nameOf(element), field: true }
})()`

/** The name of an element of the agent's step, for its cursor. */
export const NAME_OF = `(element) => {
  ${NAMED}
  const pressed = pressedAt(element) || element
  return nameOf(pressed)
}`

export const MAX_SELECTION = 100_000

/** The text selected in a frame, a password's aside. */
export const SELECTED = `(() => {
  const mark = Symbol.for('even-keel.password')
  let element = document.activeElement
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement
  if (element && (element.localName === 'textarea' || element.localName === 'input')) {
    if (element.type === 'password' || element[mark]) return ''
    try {
      if (element.selectionEnd > element.selectionStart) return element.value.slice(element.selectionStart, element.selectionEnd).slice(0, ${MAX_SELECTION})
    } catch {}
  }
  return String(getSelection() || '').slice(0, ${MAX_SELECTION})
})()`
