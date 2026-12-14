/** The sheet that owns the one icon button style (docs/design/blocks.md, "Icon button"). */
export const ICON_BUTTON_SHEET = 'styles/controls.css'

const NAMED = /button|close|remove|toggle|refresh|reset|handle|undo|attach|clear|__page|unfile|__pencil/

/**
 * The selectors outside `controls.css` whose rule looks like an icon button of its own: a square of at most 32 px with a
 * colour that either shows the pointer or is named as a button. They stay only as listed exceptions.
 */
export function iconButtonLookalikes(sheets: Record<string, string>): string[] {
  const found = new Set<string>()
  for (const [path, css] of Object.entries(sheets)) {
    if (path === ICON_BUTTON_SHEET) continue
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1]!.trim().split('\n').at(-1)!.trim()
      const body = rule[2]!
      const width = /\bwidth:\s*(\d+)px/.exec(body)?.[1]
      const height = /\bheight:\s*(\d+)px/.exec(body)?.[1]
      if (width === undefined || width !== height || Number(width) > 32) continue
      if (!/\n\s+color:/.test(body) || !(body.includes('cursor: pointer') || NAMED.test(selector))) continue
      found.add(selector)
    }
  }
  return [...found].sort()
}

/** The selectors the exceptions section of `blocks.md` lists: the first backticked cell of each table row. */
export function listedExceptions(doc: string): string[] {
  const section = /### Icon button exceptions\n([\s\S]*?)(?=\n#{2,3} |$)/.exec(doc.replace(/\r\n/g, '\n'))?.[1] ?? ''
  return [...section.matchAll(/^\| `([^`]+)`/gm)].map((row) => row[1]!).sort()
}
