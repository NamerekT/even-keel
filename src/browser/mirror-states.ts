import { STATE } from './mirror-shape.js'

/**
 * Runs in every document of a tab before its scripts: the browser lists no registered property, and the mirror may begin
 * after the page has registered its own. A proxy, so that the function still reads as the browser's.
 */
export const KEEP_PROPERTIES = `(() => {
  if (typeof CSS === 'undefined' || !CSS.registerProperty) return
  const kept = []
  window[Symbol.for('even-keel.properties')] = kept
  CSS.registerProperty = new Proxy(CSS.registerProperty, {
    apply(register, self, args) {
      const result = Reflect.apply(register, self, args)
      const { name, syntax, inherits, initialValue } = args[0]
      kept.push({ name, syntax, inherits, initialValue })
      return result
    },
  })
})()`

/**
 * What runs in a mirrored page to tell what only its scripts set, as text like the rest of `mirror-page.ts`, which holds
 * it (BTN-2500, `docs/browser/mirror.md`): none of it is in the markup, and nothing tells of its change.
 */
export const STATES = String.raw`
  /** Each element and document that holds something, with what the mirror was told of it. */
  const holding = new Map()
  /** The names the page's styles ask \`:state()\` for: a component's states cannot be listed. */
  const stateNames = new Set()
  const noteStates = (batch) => {
    for (const [, name] of stringify(batch).matchAll(/:state\(\s*([-\w]+)\s*\)/g)) stateNames.add(name)
  }
  const offIn = (sheets) => [...sheets].flatMap((sheet, at) => (sheet.disabled ? [at] : []))
  const holds = (node) => {
    const found = {}
    if (node.nodeType === 9) {
      const properties = node.defaultView && node.defaultView[Symbol.for('even-keel.properties')]
      if (properties && properties.length > 0) found.properties = properties
    }
    const root = node.nodeType === 9 ? node : node.shadowRoot
    if (root) {
      const off = offIn(root.adoptedStyleSheets)
      if (off.length > 0) found.adoptedOff = off
    }
    if (node.nodeType !== 1) return found
    if (node.sheet && node.sheet.disabled && /^(style|link)$/.test(node.localName)) found.off = true
    if (node.localName === 'input' && node.type === 'checkbox' && node.indeterminate) found.half = true
    if (node.localName.includes('-')) {
      const states = [...stateNames].filter((name) => node.matches(':state(' + name + ')'))
      if (states.length > 0) found.states = states
    }
    return found
  }
  const tellStates = () => {
    const all = new Set(holding.keys())
    for (const root of roots) {
      all.add(root.host || root)
      for (const { ownerNode } of root.styleSheets) if (ownerNode) all.add(ownerNode)
      for (const each of root.querySelectorAll(stateNames.size > 0 ? '*' : 'input[type=checkbox]')) all.add(each)
    }
    for (const node of all) {
      const id = node.isConnected ? mirror.getId(node) : 0
      if (!(id > 0)) {
        holding.delete(node)
        continue
      }
      const found = holds(node)
      const now = stringify(found)
      if (now === (holding.get(node) || '{}')) continue
      if (now === '{}') holding.delete(node)
      else holding.set(node, now)
      own(${JSON.stringify(STATE)}, { id, ...found })
    }
  }
`
