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

export interface AnimationSpot {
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

/** The rules of a sheet, the way out aside, that set an animation with `!important`. */
export function importantAnimations(css: string): AnimationSpot[] {
  return styleRules(css).flatMap(({ selector, declarations, line }) => {
    const beats = [...declarations].some(([property, value]) => /^animation(-|$)/.test(property) && important(value))
    return beats && !EXITS.some((exit) => exit.selector === selector) ? [{ line, text: selector }] : []
  })
}
