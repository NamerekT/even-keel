import { FILLED } from './mirror-shape.js'

/**
 * What runs in a mirrored page to tell where its scripts' animations left the elements, as text like the rest of
 * `mirror-page.ts`, which holds it (BTN-2498, `docs/browser/mirror.md`): an `animate()` that fills changes nothing in the
 * markup. The CSS animations and transitions the mirror runs by itself.
 */
export const FILLS = String.raw`
  /** The elements held by a finished animation, with what the mirror was told of each, by pseudo-element. */
  const filled = new Map()
  const FRAME_WORDS = new Set(['offset', 'computedOffset', 'easing', 'composite'])
  const tellFilled = () => {
    const found = new Map()
    for (const root of roots) {
      for (const animation of root.getAnimations()) {
        if ('animationName' in animation || 'transitionProperty' in animation) continue
        const { effect } = animation
        if (!effect || !effect.target || !effect.getKeyframes) continue
        const pseudos = found.get(effect.target) || new Map()
        found.set(effect.target, pseudos)
        const pseudo = effect.pseudoElement || ''
        const at = pseudos.get(pseudo) || { ended: new Set(), moving: new Set() }
        pseudos.set(pseudo, at)
        const names = animation.playState === 'finished' && effect.getComputedTiming().progress !== null ? at.ended : at.moving
        for (const frame of effect.getKeyframes()) for (const name in frame) if (!FRAME_WORDS.has(name)) names.add(name)
      }
    }
    for (const [node, told] of filled) {
      for (const pseudo of told.keys()) {
        if (node.isConnected && found.get(node)?.has(pseudo)) continue
        told.delete(pseudo)
        const id = mirror.getId(node)
        if (node.isConnected && id > 0) own(${JSON.stringify(FILLED)}, { id, pseudo, values: {} })
      }
      if (told.size === 0) filled.delete(node)
    }
    for (const [node, pseudos] of found) {
      const id = mirror.getId(node)
      const view = node.ownerDocument.defaultView
      if (!(id > 0) || !view) continue
      for (const [pseudo, { ended, moving }] of pseudos) {
        // While another animation moves the same, its value of the moment is no end: what was told stands.
        if ([...ended].some((name) => moving.has(name))) continue
        if (ended.size === 0 && moving.size > 0) continue
        const style = view.getComputedStyle(node, pseudo || null)
        const values = {}
        for (const name of ended) values[name] = name.startsWith('--') ? style.getPropertyValue(name) : style[name]
        const now = stringify(values)
        const told = filled.get(node) || new Map()
        if (now === (told.get(pseudo) || '{}')) continue
        filled.set(node, told.set(pseudo, now))
        own(${JSON.stringify(FILLED)}, { id, pseudo, values })
      }
    }
  }
`
