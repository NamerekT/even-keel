/**
 * The guard of the turning strip (docs/design/blocks.md, "A turning strip", BTN-2478): quick presses on an arrow read as
 * a double click and select the counter beside it, so a strip that turns pages is `.turn-strip`, which selects nothing.
 * A turning button is a pressable element that shows one arrow (‹ ›, `PrevIcon`, `NextIcon`, − +) or is labelled
 * previous or next; where a file has both directions, each needs the class on itself or above it. One direction alone is
 * a way back or into a row. Used by `web/src/design.test.ts`, which refuses any spot.
 */
import ts from 'typescript'
import { styleRules } from './labelWrapRules.js'

/** The stylesheet that holds the class. */
export const TURN_SHEET = 'styles/controls.css'

const STRIP_CLASS = /(?<![\w-])turn-strip(?![\w-])/

type Direction = 'back' | 'forth'

export interface TurnSpot {
  line: number
}

const ARROWS = new Map<string, Direction>([
  ['‹', 'back'],
  ['›', 'forth'],
  ['−', 'back'],
  ['+', 'forth'],
  ['PrevIcon', 'back'],
  ['NextIcon', 'forth'],
])

const LABELS = new Set(['aria-label', 'label', 'tip'])
// The label must be that one name: a `last ? submit : next` button sends, it does not turn.
const BACK_LABEL = /^(prev|previous|newer)([A-Z]\w*)?$/
const FORTH_LABEL = /^(next|older)([A-Z]\w*)?$/

function attributes(element: ts.JsxOpeningLikeElement): ts.JsxAttribute[] {
  return element.attributes.properties.filter(ts.isJsxAttribute)
}

function labelDirection(element: ts.JsxOpeningLikeElement, file: ts.SourceFile): Direction | null {
  for (const each of attributes(element)) {
    if (!LABELS.has(each.name.getText(file)) || each.initializer === undefined || !ts.isJsxExpression(each.initializer)) continue
    const value = each.initializer.expression
    if (value === undefined || !ts.isPropertyAccessExpression(value)) continue
    if (BACK_LABEL.test(value.name.text)) return 'back'
    if (FORTH_LABEL.test(value.name.text)) return 'forth'
  }
  return null
}

/** The arrow an element shows when it shows nothing else. */
function shownDirection(element: ts.JsxElement, file: ts.SourceFile): Direction | null {
  const shown = element.children.filter((child) => !(ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces))
  const only = shown.length === 1 ? shown[0]! : null
  if (only === null) return null
  if (ts.isJsxText(only)) return ARROWS.get(only.text.trim()) ?? null
  if (ts.isJsxSelfClosingElement(only)) return ARROWS.get(only.tagName.getText(file)) ?? null
  return null
}

function directionOf(node: ts.JsxElement | ts.JsxSelfClosingElement, file: ts.SourceFile): Direction | null {
  const opening = ts.isJsxElement(node) ? node.openingElement : node
  const pressable = opening.tagName.getText(file) === 'button' || attributes(opening).some((each) => ['onClick', 'onPress'].includes(each.name.getText(file)))
  if (!pressable) return null
  return (ts.isJsxElement(node) ? shownDirection(node, file) : null) ?? labelDirection(opening, file)
}

function inStrip(node: ts.Node, file: ts.SourceFile): boolean {
  for (let each: ts.Node | undefined = node; each !== undefined; each = each.parent) {
    const opening = ts.isJsxElement(each) ? each.openingElement : ts.isJsxSelfClosingElement(each) ? each : null
    const className = opening && attributes(opening).find((one) => one.name.getText(file) === 'className')
    if (className && STRIP_CLASS.test(className.getText(file))) return true
  }
  return false
}

/** The turning buttons of one file that stand outside a turning strip. */
export function turnSpots(path: string, source: string): TurnSpot[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const directions = new Set<Direction>()
  const spots: TurnSpot[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const direction = directionOf(node, file)
      if (direction !== null) {
        directions.add(direction)
        if (!inStrip(node, file)) spots.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 })
      }
    }
    node.forEachChild(visit)
  }
  visit(file)
  return directions.size === 2 ? spots : []
}

/** Whether the sheet's `.turn-strip` still turns selection off everywhere: Safari knows only the prefixed property. */
export function turnStripRuleOk(css: string): boolean {
  const rule = styleRules(css).find(({ selector }) => selector === '.turn-strip')
  return rule !== undefined && ['user-select', '-webkit-user-select'].every((property) => rule.declarations.get(property) === 'none')
}
