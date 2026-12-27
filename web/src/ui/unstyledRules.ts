/**
 * The guard against markup that lost its styles (BTN-2638: a removed block of a stylesheet left the spend chart of
 * `/stats` unstyled): every element class (`block__element`, with a `--modifier` too) a string or template of `web/src`
 * names and no stylesheet of `web/src` has in a selector. A class some rule names only beside another one counts as
 * styled; a name built at run time and a block's own class are not read. Used by `web/src/design.test.ts` and
 * `scripts/design-baseline.ts`.
 */
import ts from 'typescript'

export interface UnstyledSpot {
  line: number
  className: string
}

const ELEMENT = /^[a-z][a-z0-9-]*__[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/

const literalKinds = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
])

/** Whether a path under `web/src` is page code the guard reads; the classes the guards themselves list are their rules. */
export function unstyledScanned(path: string): boolean {
  if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path) || path.endsWith('.d.ts') || /^ui\/\w+Rules\.ts$/.test(path)) return false
  return !/(^|\/)live\/fake[^/]*$/.test(path)
}

/** The classes the selectors of the sheets name. */
export function styledClasses(sheets: Record<string, string>): Set<string> {
  const styled = new Set<string>()
  for (const css of Object.values(sheets)) {
    // Comments and quoted `content` are not selectors.
    const code = css.replace(/\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, ' ')
    for (const found of code.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) styled.add(found[1]!)
  }
  return styled
}

/** The element classes of one file of page code with no rule, a spot per class at its first literal. */
export function unstyledSpots(path: string, source: string, styled: Set<string>): UnstyledSpot[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found = new Map<string, number>()
  const visit = (node: ts.Node): void => {
    if (literalKinds.has(node.kind)) {
      for (const className of (node as ts.LiteralLikeNode).text.split(/\s+/)) {
        if (!ELEMENT.test(className) || styled.has(className) || found.has(className)) continue
        found.set(className, file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1)
      }
    }
    node.forEachChild(visit)
  }
  visit(file)
  return [...found].map(([className, line]) => ({ line, className }))
}

/** The count per file, clean files left out, keys sorted: the shape of `web/src/unstyled-baseline.json`. */
export function unstyledCounts(files: Record<string, string>, styled: Set<string>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const path of Object.keys(files).sort()) {
    const count = unstyledSpots(path, files[path] ?? '', styled).length
    if (count > 0) counts[path] = count
  }
  return counts
}
