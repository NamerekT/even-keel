/**
 * The guard of the buttons' order (docs/design/blocks.md, "Buttons", BTN-1932): in a row of buttons the secondary ones
 * stand at the left and the primary one, the thing to do next, last at the right. A spot is a primary button followed by
 * a secondary one among the same element's children. A button is a `<button>` with the `button` class, a `CliButton` or
 * an `InstallButton`; it is primary with `button--primary` in its class (a conditional one too) or a `primary` that is not
 * `{false}`. A child behind `cond && …` or either branch of `cond ? … : …` takes its place in the row; any other element
 * or text between two buttons ends the row (a column of wide buttons under a text is none); a list built with `.map(` is
 * left to the code that orders it (`cliOfferOf`). Used by `web/src/design.test.ts`, which refuses any spot.
 */
import ts from 'typescript'

export interface ButtonOrderSpot {
  /** The line of the primary button that stands before a secondary one. */
  line: number
}

/** Whether a path under `web/src` is page code the guard reads. */
export function buttonOrderScanned(path: string): boolean {
  return path.endsWith('.tsx') && !/\.test\.tsx$/.test(path) && !/(^|\/)live\/fake[^/]*$/.test(path)
}

const BUTTON_COMPONENTS = new Set(['CliButton', 'InstallButton'])
const BUTTON_CLASS = /(?<![\w-])button(?![\w-])/

type Kind = 'primary' | 'secondary' | null

function attribute(element: ts.JsxOpeningLikeElement, name: string, file: ts.SourceFile): ts.JsxAttribute | undefined {
  return element.attributes.properties.find((each): each is ts.JsxAttribute => ts.isJsxAttribute(each) && each.name.getText(file) === name)
}

function kindOfElement(element: ts.JsxOpeningLikeElement, file: ts.SourceFile): Kind {
  const tag = element.tagName.getText(file)
  if (BUTTON_COMPONENTS.has(tag)) {
    const primary = attribute(element, 'primary', file)
    if (primary === undefined) return 'secondary'
    return primary.initializer?.getText(file) === '{false}' ? 'secondary' : 'primary'
  }
  if (tag !== 'button') return null
  const className = attribute(element, 'className', file)?.initializer?.getText(file)
  if (className === undefined || !BUTTON_CLASS.test(className)) return null
  return className.includes('button--primary') ? 'primary' : 'secondary'
}

/** The button kind of one slot of a row: a JSX element, or the elements an expression child may show. */
function kindOf(node: ts.Node, file: ts.SourceFile): Kind {
  if (ts.isJsxElement(node)) return kindOfElement(node.openingElement, file)
  if (ts.isJsxSelfClosingElement(node)) return kindOfElement(node, file)
  if (ts.isParenthesizedExpression(node)) return kindOf(node.expression, file)
  if (ts.isJsxExpression(node)) return node.expression === undefined ? null : kindOf(node.expression, file)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return kindOf(node.right, file)
  if (ts.isConditionalExpression(node)) {
    const kinds = [kindOf(node.whenTrue, file), kindOf(node.whenFalse, file)]
    return kinds.includes('primary') ? 'primary' : kinds.includes('secondary') ? 'secondary' : null
  }
  return null
}

/** The primary buttons of one file that stand before a secondary button of their row. */
export function buttonOrderSpots(path: string, source: string): ButtonOrderSpot[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const spots: ButtonOrderSpot[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      let primary: ts.Node | null = null
      for (const child of node.children) {
        if (ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces) continue
        const kind = kindOf(child, file)
        // Anything else between them ends the row: buttons stacked under a text or a field are no row.
        if (kind === null && !ts.isJsxExpression(child)) primary = null
        else if (kind === 'primary') primary = child
        else if (kind === 'secondary' && primary !== null) {
          spots.push({ line: file.getLineAndCharacterOfPosition(primary.getStart(file)).line + 1 })
          primary = null
        }
      }
    }
    node.forEachChild(visit)
  }
  visit(file)
  return spots
}
