import ts from 'typescript'

/** `,` before one of these closes a list, leaves an array hole or is the `<T,>` of a TSX generic. */
const AFTER_COMMA = /^[\s,)\]}>]/

/**
 * The places where a comma or a colon has no space after it, or `=` none around it, `path:line: what: text` each.
 * Only the parser's tokens are looked at, so strings, template text, regular expressions, comments and JSX text are
 * not code here.
 */
export function lostSpaces(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []

  const report = (at: number, what: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(at)
    found.push(`${path}:${line + 1}: ${what}: ${text.split('\n')[line]!.trim()}`)
  }

  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    const start = node.getStart(source)
    const next = text.slice(node.end, node.end + 1)
    if (node.kind === ts.SyntaxKind.CommaToken) {
      if (next !== '' && !AFTER_COMMA.test(next)) report(start, 'no space after ,')
    } else if (node.kind === ts.SyntaxKind.ColonToken) {
      if (/\S/.test(next)) report(start, 'no space after :')
    } else if (node.kind === ts.SyntaxKind.EqualsToken && !ts.isJsxAttribute(node.parent)) {
      if (/\S/.test(text[start - 1] ?? '')) report(start, 'no space before =')
      else if (/\S/.test(next)) report(start, 'no space after =')
    }
    for (const child of node.getChildren(source)) visit(child)
  }

  visit(source)
  return found
}
