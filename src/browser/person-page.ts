/** What is read in a page about a person's input and the agent's cursor, as text for the reason of `in-page.ts`. */
import { PASSWORD } from './in-page.js'
import { PICKED_FIELDS } from './page-shape.js'
import { MAX_PICK } from './tab-input.js'

/** The names of an element for a person and for the agent: never what a field holds. */
export const NAMED = `
  const tidy = (value) => (typeof value === 'string' ? value.replace(/\\s+/g, ' ').trim() : '')
  const isField = (element) => element.isContentEditable || element.localName === 'textarea' || element.localName === 'select' || (element.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|color|range)$/.test(element.type))
  const mark = (element) => {
    if (element.localName === 'input' && (element.type === 'password' || /current-password|new-password|one-time-code/.test(element.getAttribute('autocomplete') || ''))) element.setAttribute('${PASSWORD}', '')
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

/** The types of a field whose `<datalist>` is suggestions for what is typed, not marks in a window of its own. */
export const SUGGESTED = '/^(text|search|url|tel|email|number)$/'

/**
 * The focused field of a frame while the browser shows its list, calendar or palette outside the page; one the page draws
 * itself (`base-select`) is in the picture already. With `asked` a field with a `<datalist>` too, which is never `:open`
 * (BTN-2317): whether its suggestions show is the caller's to know. With `noMenus` a `<select>` as well: the browser
 * cancels its list at once there, and it is `:open` for a moment or never (BTN-2690).
 */
export const openField = (asked: boolean, noMenus = false) => `(() => {
  let element = document.activeElement
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement
  if (!element || !/^(select|input)$/.test(element.localName)) return null
  // A frame keeps its active element when the focus goes to another one; a field of several values is not completed whole.
  if (${asked} && element.list && ${SUGGESTED}.test(element.type) && !element.multiple && !element.readOnly && !element.disabled) return document.hasFocus() ? element : null
  // One of several rows stands in the page.
  const cancelled = ${asked && noMenus} && element.localName === 'select' && !element.multiple && element.size <= 1 && !element.disabled && document.hasFocus()
  if (!cancelled && !element.matches(':open')) return null
  if (element.localName === 'input') return ${JSON.stringify(PICKED_FIELDS)}.includes(element.type) ? element : null
  return getComputedStyle(element).appearance === 'base-select' ? null : element
})()`

const MAX_OPTIONS = 2_000
const MAX_OPTION_CHARS = 200
/** Suggestions are told anew at every letter, and typing narrows them. */
const MAX_SUGGESTIONS = 500

/** What such a field offers. Suggestions are those that hold every typed word; none once the field holds the only one whole. */
export const OFFERS = `(element) => {
  ${NAMED}
  const cut = (text) => tidy(text).slice(0, ${MAX_OPTION_CHARS})
  const name = nameOf(element)
  if (element.localName === 'input' && ${SUGGESTED}.test(element.type)) {
    const words = element.value.toLowerCase().split(/\\s+/).filter(Boolean)
    const offers = new Map()
    for (const option of element.list ? element.list.options : []) {
      const { value } = option
      if (value === '' || value.length > ${MAX_PICK} || option.disabled || offers.has(value)) continue
      const label = cut(value)
      const note = cut(option.label)
      const text = (value + ' ' + note).toLowerCase()
      if (words.every((word) => text.includes(word))) offers.set(value, { value, label, ...(note !== '' && note !== label && { note }), group: null, off: false })
      if (offers.size === ${MAX_SUGGESTIONS}) break
    }
    if (offers.size === 1 && offers.has(element.value)) offers.clear()
    return { type: 'datalist', name, value: '', options: [...offers.values()], min: '', max: '', step: '' }
  }
  if (element.localName === 'input') return { type: element.type, name, value: element.value, options: [], min: element.min, max: element.max, step: element.step }
  const options = [...element.options].slice(0, ${MAX_OPTIONS}).flatMap((option, index) => {
    if (getComputedStyle(option).display === 'none') return []
    const group = option.closest('optgroup')
    return [{ value: String(index), label: cut(option.label), group: group && cut(group.label), off: option.disabled || (group !== null && group.disabled) }]
  })
  return { type: 'select', name, value: String(element.selectedIndex), options, min: '', max: '', step: '' }
}`

/**
 * Closes the open list of a `<select>`; `false` — the field is another one. Not by Escape: on macOS the list is a menu of
 * the system, so the key would reach the page and leave the list open. Chromium closes either kind at once when the field
 * loses its box, and with the box back in the same task the page gets no event and the field keeps the focus.
 */
export const CLOSE_LIST = `(element) => {
  if (element.localName !== 'select') return false
  const { style } = element
  const styled = element.hasAttribute('style')
  const [display, priority] = [style.getPropertyValue('display'), style.getPropertyPriority('display')]
  style.setProperty('display', 'none', 'important')
  getComputedStyle(element).display
  // Not the attribute's text: a page that forbids inline styles would not take it back.
  if (display === '') style.removeProperty('display')
  else style.setProperty('display', display, priority)
  if (!styled) element.removeAttribute('style')
  return true
}`

/** Gives such a field the person's value, told to the page as their own pick would be; whether it took it. */
export const PICK = `(element, value) => {
  if (!element.isConnected || element.disabled) return false
  if (element.localName === 'select') {
    const option = element.options[Number(value)]
    if (!option || option.disabled || (option.closest('optgroup') || {}).disabled) return false
    if (element.selectedIndex === option.index) return true
    element.selectedIndex = option.index
  } else {
    const before = element.value
    // Past a setter a library puts on the element itself, as React does: it would not see the change.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value)
    if (element.value === before) return true
  }
  element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}`

/** The name of an element of the agent's step, for its cursor. */
export const NAME_OF = `(element) => {
  ${NAMED}
  const pressed = pressedAt(element) || element
  return nameOf(pressed)
}`

export const MAX_SELECTION = 100_000

/** The text selected in a frame, a password's aside. */
export const SELECTED = `(() => {
  let element = document.activeElement
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement
  if (element && (element.localName === 'textarea' || element.localName === 'input')) {
    if (element.type === 'password' || element.hasAttribute('${PASSWORD}')) return ''
    try {
      if (element.selectionEnd > element.selectionStart) return element.value.slice(element.selectionStart, element.selectionEnd).slice(0, ${MAX_SELECTION})
    } catch {}
  }
  return String(getSelection() || '').slice(0, ${MAX_SELECTION})
})()`
