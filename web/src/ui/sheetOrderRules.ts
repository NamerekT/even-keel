/**
 * A stylesheet both `@import`ed by another and imported by a module lands in the build twice: inlined into its importer,
 * and as a chunk of its own that `index.html` may link after the importer. That second copy then beats every rule of
 * equal weight the importer set for the same selector, a `@media` override included, while `vite` dev keeps the order
 * (BTN-2001: `/stats` kept its 240 px column on a phone). Such a sheet's selectors are styled in that sheet alone.
 */
export interface SheetOverride {
  importer: string
  imported: string
  selectors: string[]
}

/** The class selectors a sheet styles, in a block of its own or inside an at-rule; keyframe steps and at-rule heads are skipped. */
export function classSelectors(css: string): Set<string> {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]*\{/g, '{')
  const found = new Set<string>()
  for (const match of bare.matchAll(/([^{};]+)\{/g)) {
    for (const part of match[1]!.split(',')) {
      const selector = part.trim().replace(/\s+/g, ' ')
      if (selector.includes('.')) found.add(selector)
    }
  }
  return found
}

/** A relative specifier resolved against the folder of the file it is written in; `/`-separated, no `node:path` (the page code stays node-free). */
function resolved(from: string, specifier: string): string {
  const parts = from.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/** The sheets `@import`ed by a sheet, as paths under the same root as its own. */
function sheetImports(path: string, css: string): string[] {
  return [...css.matchAll(/^@import\s+['"]([^'"]+\.css)['"]/gm)].map((match) => resolved(path, match[1]!))
}

/** The sheets a module imports for their side effect, as paths under the same root as its own. */
function moduleSheets(path: string, source: string): string[] {
  return [...source.matchAll(/^import\s+['"](\.{1,2}\/[^'"]+\.css)['"]/gm)].map((match) => resolved(path, match[1]!))
}

/** Each importer that restyles a selector of a sheet it `@import`s while a module imports that sheet too. Paths use `/`. */
export function sharedSheetOverrides(sheets: Record<string, string>, modules: Record<string, string>): SheetOverride[] {
  const loaded = new Set(Object.entries(modules).flatMap(([path, source]) => moduleSheets(path, source)))
  return Object.entries(sheets).flatMap(([importer, css]) =>
    sheetImports(importer, css)
      .filter((imported) => loaded.has(imported) && sheets[imported] !== undefined)
      .flatMap((imported) => {
        const own = classSelectors(sheets[imported]!)
        const selectors = [...classSelectors(css)].filter((selector) => own.has(selector))
        return selectors.length === 0 ? [] : [{ importer, imported, selectors }]
      }),
  )
}
