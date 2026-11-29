/**
 * The guard of text fields on a touch screen (docs/design/fields.md, "Font on a touch screen", BTN-1901): Safari
 * on iOS zooms the page into any field whose font is under 16 px when it takes the focus, so one rule of `base.css` gives
 * every field 16 px under `@media (pointer: coarse)` with `!important`, over whatever size its own class sets. The guard
 * checks that rule is there and that no other stylesheet sets a font with `!important`, which could beat it. Used by
 * `web/src/design.test.ts`.
 */

/** The stylesheet under `web/src` that holds the rule. */
export const TOUCH_FIELD_SHEET = 'styles/base.css'

/** The elements Safari zooms into, as the rule's selector must start one of its compounds with each. */
export const TOUCH_FIELDS = ['input', 'textarea', 'select', '[contenteditable]'] as const

/** The smallest font, in px, Safari does not zoom into. */
const SMALLEST = 16

export interface ImportantFont {
  line: number
  text: string
}

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
}

/** The text between the brace that opens at `open` and its matching closing brace. */
function blockAt(text: string, open: number): string {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    if (text[index] === '{') depth++
    else if (text[index] === '}' && --depth === 0) return text.slice(open + 1, index)
  }
  return text.slice(open + 1)
}

/** A selector's top-level compounds, with the insides of `:not(…)` and the like dropped. */
function compounds(selector: string): string[] {
  let flat = selector
  for (let before = ''; before !== flat; ) {
    before = flat
    flat = flat.replace(/\([^()]*\)/g, '()')
  }
  return flat.split(',').map((part) => part.trim())
}

/** Whether a declaration block gives the font size `!important` and at least 16 px: a `--text-<px>` token or px. */
function bigEnough(declarations: string): boolean {
  const size = /(?:^|;)\s*font-size\s*:\s*([^;]+?)\s*!important\s*(?:;|$)/.exec(declarations)?.[1]
  const px = size === undefined ? undefined : (/^var\(--text-(\d+)\)$/.exec(size) ?? /^(\d+)px$/.exec(size))?.[1]
  return px !== undefined && Number(px) >= SMALLEST
}

/** Whether a stylesheet has, under `@media (pointer: coarse)`, a rule giving every field of `TOUCH_FIELDS` 16 px. */
export function touchFieldRuleOk(css: string): boolean {
  const text = withoutComments(css)
  for (const media of text.matchAll(/@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g)) {
    const body = blockAt(text, media.index + media[0].length - 1)
    for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const starts = compounds(rule[1]!)
      const covered = TOUCH_FIELDS.every((field) => starts.some((start) => start.startsWith(field)))
      if (covered && bigEnough(rule[2]!)) return true
    }
  }
  return false
}

/** The lines of a stylesheet that set a font (`font` or `font-size`) with `!important`. */
export function importantFonts(css: string): ImportantFont[] {
  return withoutComments(css)
    .split('\n')
    .flatMap((text, index) => (/(?:^|[;{\s])font(?:-size)?\s*:[^;{}]*!important/.test(text) ? [{ line: index + 1, text: text.trim() }] : []))
}
