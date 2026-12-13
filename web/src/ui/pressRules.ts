/**
 * The guard of pressable blocks (docs/design.md, "A pressable block", BTN-2110): a pseudo-element stretched over a whole
 * block to catch its press. Whatever has its own `position` paints over such a layer and swallows the press, so the only
 * one is `ui/press.css`, whose block hands those presses to its key. Used by `web/src/design.test.ts`.
 */
import { styleRules } from './labelWrapRules.js'

/** The one stylesheet that stretches a press: the shared mechanism itself. */
export const PRESS_SHEET = 'ui/press.css'

export interface PressSpot {
  line: number
  text: string
}

const zero = (value: string | undefined): boolean => value !== undefined && /^(0(px)?\s*)+$/.test(value)

/** The rules of a sheet that stretch a `::before` or an `::after` over the whole of its block and let it take presses. */
export function stretchedPressSpots(css: string): PressSpot[] {
  return styleRules(css).flatMap(({ selector, declarations, line }) => {
    const reaches = zero(declarations.get('inset')) || ['top', 'right', 'bottom', 'left'].every((side) => zero(declarations.get(side)))
    // `margin: auto` centres a mark of its own size, such as the spinner of a busy button.
    const covers = reaches && declarations.get('margin') !== 'auto'
    const stretched = /::?(before|after)\b/.test(selector) && declarations.get('position') === 'absolute' && covers
    return stretched && declarations.get('pointer-events') !== 'none' ? [{ line, text: selector }] : []
  })
}
