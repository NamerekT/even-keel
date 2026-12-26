/**
 * What runs in a mirrored page to give a style its lost values back, as text like the rest of `mirror-page.ts`, which holds
 * it (BTN-2491, `docs/browser/mirror.md`). The recorder reads the styles out of `cssRules`, and there Chromium leaves a
 * shorthand with a variable empty once a longhand follows it: `padding: var(--room); padding-top: 0` comes back as
 * `padding-right: ; …`. Such a rule is put back as its source has it, and every other stays as the recorder told it, with
 * what the page's scripts changed.
 */
export const STYLES = String.raw`
  /** An empty custom property is a value like any other. */
  const LOST = /[{;]\s*-?[a-z][\w-]*:\s*(?:!important)?;/
  const isLossy = (css) => LOST.test(css)
  const SUBSTITUTED = /\b(?:var|env|attr|if|inherit)\(|--[\w-]+\(/i
  const TOKEN = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|url\(\s*[^"'\s)][^)]*\)|\\[\s\S]|[{}();[\]]/gi
  const GROUP = /^(?:\s|\/\*[\s\S]*?\*\/)*@(?:media|supports|layer|container|scope|starting-style)\b/i
  /** The rules of a style sheet's text, each whole with those nested in it; the ones of a group, such as a media query, one by one. */
  const rulesIn = (css) => {
    const found = []
    let start = 0
    let depth = 0
    let brackets = 0
    for (const { 0: token, index } of css.matchAll(TOKEN)) {
      const end = index + token.length
      if (token === '(' || token === '[') brackets++
      else if (token === ')' || token === ']') brackets = Math.max(0, brackets - 1)
      else if (token === '{') {
        if (depth === 0 && GROUP.test(css.slice(start, index))) start = end
        else depth++
      } else if (token === '}') {
        if (depth > 0 && --depth > 0) continue
        found.push(css.slice(start, end))
        start = end
      } else if (token === ';' && depth === 0 && brackets === 0) start = end
    }
    // The browser closes by itself what the text left open.
    if (depth > 0) found.push(css.slice(start) + '}'.repeat(depth))
    return found
  }
  const absolute = (css, base) =>
    css.replace(/url\(\s*(?:'([^']*)'|"([^"]*)"|((?:\\.|[^\\()"'\s])+))\s*\)/gi, (whole, a, b, c) => {
      const link = a || b || c
      if (!link || /^(?:[a-z][a-z+.-]*:|#|\/\/)/i.test(link)) return whole
      try { return 'url("' + new URL(link, base).href + '")' } catch { return whole }
    })
  /** The rules of the text that the browser gives back without their values: as it does, and as they were written. */
  const lossesOf = ({ text, base }) => {
    const sheet = new CSSStyleSheet()
    const found = []
    for (const rule of rulesIn(absolute(text, base))) {
      if (!SUBSTITUTED.test(rule)) continue
      sheet.replaceSync(rule)
      const [read] = sheet.cssRules
      if (read && isLossy(read.cssText)) found.push([read.cssText, rule])
    }
    return found
  }
  /** The recorder writes a style with a text in place of its background so. */
  const clipped = (css) => css.replace(/\sbackground-clip:\s*text;/g, ' -webkit-background-clip: text; background-clip: text;')
  /** The recorder's text of a style with the lost rules as the sources have them; the sources in the order it wrote them. */
  const mended = (css, sources) => {
    const written = new Map()
    for (const [read, rule] of sources.flatMap(lossesOf)) written.set(read, [...(written.get(read) || []), rule])
    for (const [read, rules] of written) {
      for (const lost of new Set([read, clipped(read)])) {
        let done = ''
        let from = 0
        let count = 0
        for (let at = css.indexOf(lost); at >= 0; at = css.indexOf(lost, at + 1)) {
          // Not the end of another rule: ".a {…}" stands in ".b .a {…}" too.
          if (at < from || !/(?:^|[{};/])\s*$/.test(css.slice(Math.max(0, at - 40), at))) continue
          done += css.slice(from, at) + rules[Math.min(count++, rules.length - 1)]
          from = at + lost.length
        }
        css = done + css.slice(from)
      }
    }
    return css
  }
  /** An element's own style with its lost values as the page computes them: no text of it is left anywhere (BTN-2505). */
  const computedOwn = (node) => {
    const own = node?.getAttribute?.('style')
    if (!own || !isLossy(';' + own)) return
    const now = node.ownerDocument.defaultView?.getComputedStyle(node)
    if (!now) return
    return Array.from(node.style, (name) => {
      const priority = node.style.getPropertyPriority(name)
      return name + ': ' + (node.style.getPropertyValue(name) || now.getPropertyValue(name)) + (priority && ' !' + priority) + ';'
    }).join(' ')
  }
  /** Where the rules of a sheet were written, those it imports first, as the recorder writes them: a text, or the address of a file. */
  const sourcesOf = (sheet, own) => {
    let rules
    try { rules = sheet.cssRules } catch { return [] }
    const found = []
    for (const { styleSheet } of rules) if (styleSheet) found.push(...sourcesOf(styleSheet))
    found.push(own || { url: sheet.href })
    return found
  }
`
