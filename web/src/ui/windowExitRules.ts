/**
 * The guard of a window's way out (docs/design/blocks.md, "A window comes and goes with a fade", BTN-2312): the window
 * fades out where it was mounted, so a rule of that place (`.form > :not(.bar)`) could give it the place's own animation
 * and show it once more. `!important` puts the way out over any such rule, as long as no other animation has it. Used by
 * `web/src/design.test.ts`.
 */
import { styleRules } from './labelWrapRules.js'

/** The stylesheet under `web/src` that holds the way out. */
export const WINDOW_EXIT_SHEET = 'styles/windows.css'

/** The rules of the way out, each with the keyframes it plays; `windowExit.ts` waits for the window's by name. */
const EXITS = [
  { selector: 'dialog[data-window-leaving]', keyframes: 'window-out' },
  { selector: 'dialog[data-window-leaving]::backdrop', keyframes: 'window-out-behind' },
] as const

export interface RuleSpot {
  line: number
  text: string
}

const important = (value: string): boolean => /!\s*important$/.test(value)

/** The selectors of the way out that a sheet does not give their animation with `!important`. */
export function missingWindowExits(css: string): string[] {
  const rules = styleRules(css)
  return EXITS.filter(
    ({ selector, keyframes }) =>
      !rules.some((rule) => {
        const animation = rule.selector === selector ? rule.declarations.get('animation') : undefined
        return animation !== undefined && important(animation) && animation.split(/\s+/).includes(keyframes)
      }),
  ).map(({ selector }) => selector)
}

/** Gone with the way out whatever they are: it plays an animation of its own. */
const MOTION = /^(animation|transition)(-|$)/

/** What `windowExit.ts` carries over or sets on the window itself; `visibility` is the default one without the rule. */
const KEPT = /^(display|visibility|top|right|bottom|left|width|height|max-width|max-height|(inset|margin)(-.*)?)$/

/** `[open]` in a selector, not asked about with `:has` or `:not` and not of a `<details>`: on the window, or above the styled. */
function openPlace(selector: string): 'own' | 'above' | null {
  const places = selector
    .replace(/:(has|not)\((?:[^()]|\([^()]*\))*\)/g, '')
    .split(',')
    .map((part) => {
      const compounds = part.trim().split(/\s*[>+~]\s*|\s+/)
      const at = compounds.findIndex((each) => each.includes('[open]') && !/^details(?![\w-])/.test(each))
      if (at < 0) return null
      return at === compounds.length - 1 && !compounds[at]!.includes('::') ? 'own' : 'above'
    })
  return places.includes('above') ? 'above' : places.includes('own') ? 'own' : null
}

/** The rules that hold only while a window is open: it fades away closed, so what they declare is gone for the fade. */
export function lostAtExit(css: string): RuleSpot[] {
  return styleRules(css).flatMap(({ selector, declarations, line }) => {
    const place = openPlace(selector)
    if (place === null) return []
    const lost = [...declarations.keys()].filter((property) => !MOTION.test(property) && !(place === 'own' && KEPT.test(property)))
    return lost.length === 0 ? [] : [{ line, text: `${selector}: ${lost.join(', ')}` }]
  })
}

/** The rules of a sheet, the way out aside, that set an animation with `!important`. */
export function importantAnimations(css: string): RuleSpot[] {
  return styleRules(css).flatMap(({ selector, declarations, line }) => {
    const beats = [...declarations].some(([property, value]) => /^animation(-|$)/.test(property) && important(value))
    return beats && !EXITS.some((exit) => exit.selector === selector) ? [{ line, text: selector }] : []
  })
}
