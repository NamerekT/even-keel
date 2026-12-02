/**
 * The guard of short labels (docs/design/blocks.md, "Short labels", BTN-2009): the body's `overflow-wrap: anywhere`
 * lets a flex item shrink to one letter, and Safari, whose fonts are wider, then split "Cancel" and "ASD-2". A button
 * wraps between words only (`overflow-wrap: break-word` on `.button`), a task key and a plaque never wrap, and no rule
 * gives them `anywhere` back or lets a button shrink under its label with `min-width: 0`. Used by `web/src/design.test.ts`.
 */

/** The short labels: a button, a plaque, a task key of the chain, its archive and the backlog. */
export const SHORT_LABELS = ['button', 'chip', 'tag', 'block__key', 'archived__key', 'backlog__key'] as const

/** The base rules each short label keeps: the stylesheet under `web/src`, its selector and the declaration. */
export const LABEL_BASES = [
  { sheet: 'styles/controls.css', selector: '.button', declaration: 'overflow-wrap: break-word' },
  { sheet: 'styles/chain.css', selector: '.chip, .tag', declaration: 'white-space: nowrap' },
  { sheet: 'styles/chain.css', selector: '.block__key', declaration: 'white-space: nowrap' },
  { sheet: 'styles/chain.css', selector: '.archived__key', declaration: 'white-space: nowrap' },
] as const

export interface StyleRule {
  selector: string
  declarations: Map<string, string>
  line: number
}

export interface LabelWrapSpot {
  line: number
  text: string
}

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
}

function declarationsOf(body: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const part of body.split(';')) {
    const colon = part.indexOf(':')
    if (colon > 0) found.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim().toLowerCase())
  }
  return found
}

/** Every style rule of a sheet, those inside `@media` and `@supports` too, with its selector squeezed to one line. */
export function styleRules(css: string): StyleRule[] {
  const text = withoutComments(css)
  const rules: StyleRule[] = []
  const open: { prelude: string; line: number; from: number }[] = []
  let start = 0
  let quote: string | null = null
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quote !== null) {
      if (char === '\\') index++
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '{') {
      const prelude = text.slice(start, index)
      const lead = prelude.length - prelude.trimStart().length
      open.push({ prelude: prelude.trim().replace(/\s+/g, ' '), line: text.slice(0, start + lead).split('\n').length, from: index + 1 })
      start = index + 1
    } else if (char === '}') {
      const rule = open.pop()
      if (rule !== undefined && !rule.prelude.startsWith('@')) {
        const body = text.slice(rule.from, index)
        // A rule with nested rules keeps only its own declarations, before the first nested one.
        rules.push({ selector: rule.prelude, declarations: declarationsOf(body.includes('{') ? body.slice(0, body.indexOf('{')) : body), line: rule.line })
      }
      start = index + 1
    } else if (char === ';' && open.length === 0) start = index + 1
  }
  return rules
}

/** The last compound of each selector of a list: the element the rule styles. */
function subjects(selector: string): string[] {
  return selector.split(',').map((part) => part.trim().split(/\s*[>+~]\s*|\s+/).at(-1) ?? '')
}

const names = (compound: string, label: string) => new RegExp(`\\.${label}(?![\\w-])`).test(compound)

/** The rules of a sheet that let a short label split mid-word: `anywhere` or `break-all` on one, `min-width: 0` on a button. */
export function labelWrapSpots(css: string): LabelWrapSpot[] {
  return styleRules(css).flatMap((rule) => {
    const styled = subjects(rule.selector)
    const label = styled.some((compound) => SHORT_LABELS.some((each) => names(compound, each)))
    const button = styled.some((compound) => names(compound, 'button'))
    const wrap = rule.declarations.get('overflow-wrap') === 'anywhere' || /^break-(all|word)$/.test(rule.declarations.get('word-break') ?? '')
    const shrinks = rule.declarations.get('min-width') === '0' || rule.declarations.get('min-width') === '0px'
    return (label && wrap) || (button && shrinks) ? [{ line: rule.line, text: rule.selector }] : []
  })
}

/** The base rules missing from the sheets: a base's selector without its declaration in any rule of that exact selector. */
export function missingLabelBases(sheets: Record<string, string>): string[] {
  return LABEL_BASES.filter(({ sheet, selector, declaration }) => {
    const [property, value] = declaration.split(':').map((part) => part.trim())
    return !styleRules(sheets[sheet] ?? '').some((rule) => rule.selector === selector && rule.declarations.get(property!) === value)
  }).map(({ sheet, selector, declaration }) => `${sheet} ${selector} { ${declaration} }`)
}
