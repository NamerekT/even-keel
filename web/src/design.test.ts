import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import alignBaselineText from './align-baseline.json?raw'
import baselineText from './design-baseline.json?raw'
import glueBaselineText from './glue-baseline.json?raw'
import noteBaselineText from './note-baseline.json?raw'
import rowBaselineText from './row-baseline.json?raw'
import unstyledBaselineText from './unstyled-baseline.json?raw'
import { alignCounts, alignSpots } from './ui/alignRules.js'
import { buttonOrderScanned, buttonOrderSpots } from './ui/buttonOrderRules.js'
import { compareBaseline, cssViolations, violationCounts } from './ui/cssRules.js'
import { endlessSpots } from './ui/endlessRules.js'
import { iconButtonLookalikes, listedExceptions } from './ui/iconButtonRules.js'
import { glueCounts, glueScanned, glueSpots } from './ui/glueRules.js'
import { labelWrapSpots, missingLabelBases } from './ui/labelWrapRules.js'
import { noteCounts, noteScanned, noteSpots } from './ui/noteRules.js'
import { PRESS_SHEET, stretchedPressSpots } from './ui/pressRules.js'
import { rowCounts, rowScanned, rowSpots } from './ui/rowRules.js'
import { sharedSheetOverrides } from './ui/sheetOrderRules.js'
import { importantFonts, TOUCH_FIELD_SHEET, TOUCH_FIELDS, touchFieldRuleOk } from './ui/touchFieldRules.js'
import { TURN_SHEET, turnSpots, turnStripRuleOk } from './ui/turnRules.js'
import { styledClasses, unstyledCounts, unstyledScanned, unstyledSpots } from './ui/unstyledRules.js'
import { importantAnimations, lostAtExit, missingWindowExits, WINDOW_EXIT_SHEET } from './ui/windowExitRules.js'

// Read from the disk, not through `import.meta.glob`: vitest's module cache keeps a glob's file list from the transform
// that first ran, so a file added later would stay unseen until this test changes.
const root = fileURLToPath(new URL('.', import.meta.url))
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))
// Every file of `web/src`, keyed as the baselines key it: the path under `web/src`.
const files = Object.fromEntries(walk(root).map((file) => [relative(root, file).replaceAll('\\', '/'), file]))
const read = (filter: (path: string) => boolean) =>
  Object.fromEntries(Object.keys(files).filter(filter).map((path) => [path, readFileSync(files[path]!, 'utf8')]))

const sheets = read((path) => path.endsWith('.css'))
const sources = read((path) => path.endsWith('.tsx'))
// The page code and stylesheets the glue guard reads (`glueScanned`).
const pageFiles = read(glueScanned)
// The page code the note guard reads (`noteScanned`).
const codeFiles = read(noteScanned)
// The page code the row guard reads (`rowScanned`).
const rowFiles = read(rowScanned)
// The page code the guard of unstyled classes reads (`unstyledScanned`).
const markupFiles = read(unstyledScanned)

/** The lines of every `add-package__body` div of a source, matched to its closing tag by counting divs. */
function dialogBodies(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = []
  for (const open of source.matchAll(/<div\b[^>]*?className=["{`][^"]*\badd-package__body\b/g)) {
    const tags = /<div\b|<\/div>/g
    tags.lastIndex = open.index
    let depth = 0
    let end = source.length
    for (const tag of source.matchAll(tags)) {
      depth += tag[0] === '</div>' ? -1 : 1
      if (depth === 0) {
        end = tag.index + tag[0].length
        break
      }
    }
    const first = source.slice(0, open.index).split('\n').length
    source.slice(open.index, end).split('\n').forEach((text, index) => found.push({ line: first + index, text }))
  }
  return found
}

/** Whether a position of a source sits inside the callback of a `.map(`: an open parenthesis around it follows `map`. */
function insideMap(source: string, at: number): boolean {
  let depth = 0
  for (let index = at - 1; index >= 0; index--) {
    const char = source[index]
    if (char === ')') depth++
    else if (char === '(') {
      if (depth > 0) depth--
      else if (/\.(flat)?[mM]ap$/.test(source.slice(Math.max(0, index - 8), index))) return true
    }
  }
  return false
}

// Four of the guards parse every page of `web/src`: under a second each alone, past vitest's default 5 s beside other
// test files on a loaded host (EKR-264).
const SCAN_TIMEOUT_MS = 60_000

describe('the design rules over web/src (docs/design/tokens.md, "Guards")', { timeout: SCAN_TIMEOUT_MS }, () => {
  it('in-flow disclosures use Fold rather than native details', () => {
    expect(Object.keys(sources).filter((path) => /<details\b/.test(sources[path]!))).toEqual([])
  })
  it('a dialog refusal sits next to its buttons, never inside the scrolling body where it can stay below the fold', () => {
    const inside = Object.entries(sources).flatMap(([path, source]) =>
      dialogBodies(source).filter(({ text }) => /\bnotice--error\b|<DialogFailure\b/.test(text)).map(({ line }) => `${path}:${line}`),
    )
    expect(inside, 'Put the refusal between add-package__body and the footer as DialogFailure of ui/DialogFailure.tsx (docs/design/fields.md, "The error of a whole form")').toEqual([])
  })
  it('a checkbox only picks items of a list; a single on/off option is a switch', () => {
    const single = Object.entries(sources).flatMap(([path, source]) =>
      [...source.matchAll(/type="checkbox"/g)]
        .filter((found) => !insideMap(source, found.index))
        .map((found) => `${path}:${source.slice(0, found.index).split('\n').length}`),
    )
    expect(single, 'Use Switch or SwitchField of pages/settingsParts.tsx for one option (docs/design/fields.md, "Switch")').toEqual([])
  })
  it('a button closes or removes with CloseIcon, never the "×" glyph that sits off its line box\'s middle', () => {
    const glyphs = Object.entries(sources).flatMap(([path, source]) =>
      [...source.matchAll(/>\s*(?:×|\{(['"`])×\1\})\s*<\/button>/g)].map((found) => `${path}:${source.slice(0, found.index).split('\n').length}`),
    )
    expect(glyphs, 'Put <CloseIcon /> of ui/icons.tsx into the button (docs/design/blocks.md, "Close")').toEqual([])
  })
  it('a lazy chunk shows a placeholder while it loads, never an empty Suspense fallback', () => {
    const empty = Object.entries(sources).flatMap(([path, source]) =>
      [...source.matchAll(/<Suspense\s+fallback=\{\s*(?:null|undefined)\s*\}/g)].map((found) => `${path}:${source.slice(0, found.index).split('\n').length}`),
    )
    expect(empty, 'Open a window through LazyWindow of ui/LazyWindow.tsx, or show Loading in place (docs/web/response.md)').toEqual([])
  })
  it('a lazy window opens through LazyWindow, never with ChunkWait as a Suspense fallback, which makes it appear twice', () => {
    const twice = Object.entries(sources).flatMap(([path, source]) =>
      path.endsWith('/LazyWindow.tsx') ? [] : [...source.matchAll(/<ChunkWait\b/g)].map((found) => `${path}:${source.slice(0, found.index).split('\n').length}`),
    )
    expect(twice, 'Open it through LazyWindow of ui/LazyWindow.tsx (docs/web/response.md)').toEqual([])
  })
  it('in a row of buttons the primary one stands last, at the right of the secondary ones', () => {
    const files = read(buttonOrderScanned)
    const before = Object.entries(files).flatMap(([path, source]) => buttonOrderSpots(path, source).map((spot) => `${path}:${spot.line}`))
    expect(before, 'Move the primary button after the secondary ones of its row (docs/design/blocks.md, "Buttons")').toEqual([])
  })
  it('on a touch screen every text field gets 16 px, so Safari on iOS never zooms the page into a field on focus', () => {
    expect(touchFieldRuleOk(sheets[TOUCH_FIELD_SHEET] ?? ''), `Keep the @media (pointer: coarse) rule of ${TOUCH_FIELD_SHEET} for ${TOUCH_FIELDS.join(', ')} (docs/design/fields.md, "Font on a touch screen")`).toBe(true)
    const beating = Object.entries(sheets).flatMap(([path, css]) =>
      path === TOUCH_FIELD_SHEET ? [] : importantFonts(css).map((found) => `${path}:${found.line} ${found.text}`),
    )
    expect(beating, 'A font set with !important can beat the touch screen rule of fields: drop the !important').toEqual([])
  })
  it('a button, a plaque and a task key never split mid-word, as Safari split "Cancel" and "ASD-2"', () => {
    expect(missingLabelBases(sheets), 'Put the base rule of the short label back (docs/design/blocks.md, "Short labels")').toEqual([])
    const spots = Object.entries(sheets).flatMap(([path, css]) => labelWrapSpots(css).map((spot) => `${path}:${spot.line} ${spot.text}`))
    expect(spots, 'Drop overflow-wrap: anywhere from a short label and min-width: 0 from a button (docs/design/blocks.md, "Short labels")').toEqual([])
  })
  it('a block pressed as a whole takes pressBlock and pressKey, never a stretched layer of its own that its bars and chips cover', () => {
    const spots = Object.entries(sheets).flatMap(([path, css]) =>
      path === PRESS_SHEET ? [] : stretchedPressSpots(css).map((spot) => `${path}:${spot.line} ${spot.text}`),
    )
    expect(spots, 'Use pressBlock and pressKey of ui/press.ts (docs/design.md, "A pressable block"); a layer that takes no press gets pointer-events: none').toEqual([])
  })
  it('arrows beside a counter stand in a turning strip, where quick presses select no text', () => {
    expect(turnStripRuleOk(sheets[TURN_SHEET] ?? ''), `Keep .turn-strip of ${TURN_SHEET} with both user-select properties (docs/design/blocks.md, "A turning strip")`).toBe(true)
    const spots = Object.entries(sources).flatMap(([path, source]) => turnSpots(path, source).map((spot) => `${path}:${spot.line}`))
    expect(spots, 'Put the class turn-strip on the whole strip of the arrows and the counter (docs/design/blocks.md, "A turning strip")').toEqual([])
  })
  it('a closed window fades out whatever place it was mounted in, never with that place\'s own animation', () => {
    expect(missingWindowExits(sheets[WINDOW_EXIT_SHEET] ?? ''), `Keep !important on the window's way out in ${WINDOW_EXIT_SHEET} (docs/design/blocks.md, "A window comes and goes with a fade")`).toEqual([])
    const beating = Object.entries(sheets).flatMap(([path, css]) => importantAnimations(css).map((spot) => `${path}:${spot.line} ${spot.text}`))
    expect(beating, 'An animation set with !important can beat the way out of a window: drop the !important').toEqual([])
  })
  it('a window has no look only while open: it fades away closed', () => {
    const spots = Object.entries(sheets).flatMap(([path, css]) => lostAtExit(css).map((spot) => `${path}:${spot.line} ${spot.text}`))
    expect(spots, 'Move it to the rule without [open] (docs/design/blocks.md, "A window comes and goes with a fade")').toEqual([])
  })
  it('an endless animation stands under a modal window, where it would make every frame of the window\'s scroll dear', () => {
    const spots = Object.entries(sheets).flatMap(([path, css]) => endlessSpots(css).map((spot) => `${path}:${spot.line} ${spot.text}`))
    expect(spots, 'Add var(--endless) after `infinite` (docs/design/tokens.md, "Motion")').toEqual([])
  })
  it('a stylesheet both @imported and imported by a module is not restyled by its importer, whose rule its later copy beats', () => {
    const modules = read((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    const found = sharedSheetOverrides(sheets, modules).map((each) => `${each.importer} restyles ${each.imported}: ${each.selectors.join(', ')}`)
    expect(found, 'Move the rule, its @media override included, into the imported sheet (docs/design/tokens.md, "Guards")').toEqual([])
  })
  it('no stylesheet has more violations than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(baselineText) as Record<string, number>
    const { more, fewer } = compareBaseline(violationCounts(sheets), baseline)
    const added = more.map((file) => {
      const lines = cssViolations(sheets[file] ?? '').map((found) => `  ${file}:${found.line} [${found.rule}] ${found.text}`)
      return `${file}: ${lines.length}, the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'Use a token of web/src/styles.css :root instead of the literal value').toEqual([])
    expect(fewer, 'Fewer violations than the baseline: run `npm run design-baseline` and commit web/src/design-baseline.json').toEqual([])
  })
  it('no stylesheet puts more marks beside text by `middle` or a pixel shift than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(alignBaselineText) as Record<string, number>
    const { more, fewer } = compareBaseline(alignCounts(sheets), baseline)
    const added = more.map((file) => {
      const lines = alignSpots(sheets[file] ?? '').map((spot) => `  ${file}:${spot.line} ${spot.text}`)
      return `${file}: ${lines.length}, the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'Put the mark at the middle of the capitals: a shift counted from 1cap (docs/design/blocks.md, "Beside text")').toEqual([])
    expect(fewer, 'Fewer than the baseline: run `npm run design-baseline` and commit web/src/align-baseline.json').toEqual([])
  })
  it('an icon button has no style of its own outside controls.css, unless blocks.md lists it as an exception', () => {
    const doc = readFileSync(join(root, '../../docs/design/blocks.md'), 'utf8')
    const found = iconButtonLookalikes(sheets)
    // `.row-action` is listed for the user's decision but lives in controls.css, which the scan skips.
    const listed = listedExceptions(doc).filter((selector) => selector !== '.row-action')
    expect(found.filter((selector) => !listed.includes(selector)), 'Use .icon-button (docs/design/blocks.md, "Icon button"), or list the difference under "Icon button exceptions"').toEqual([])
    expect(listed.filter((selector) => !found.includes(selector)), 'Listed in "Icon button exceptions" but no such rule is left: remove the row').toEqual([])
  })
  it('no file glues more facts with "·" than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(glueBaselineText) as Record<string, number>
    const { more, fewer } = compareBaseline(glueCounts(pageFiles), baseline)
    const added = more.map((file) => {
      const lines = glueSpots(file, pageFiles[file] ?? '').map((spot) => `  ${file}:${spot.line} ${spot.text}`)
      return `${file}: ${lines.length} "·", the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'A fact glued with "·": put each value in a cell, a fact or a plaque (docs/design.md, "Facts are never glued")').toEqual([])
    expect(fewer, 'Fewer glued dots than the baseline: run `npm run design-baseline` and commit web/src/glue-baseline.json').toEqual([])
  })
  it('no text of a notification glues facts with "·" (BTN-2731)', () => {
    // The service writes these, not the page: no baseline, they stay clean.
    const notify = walk(join(root, '../../src/notify')).filter((file) => file.endsWith('.ts') && !/\.(test|fixture)\.ts$/.test(file))
    const spots = [...notify, join(root, '../../src/reports/label.ts')].flatMap((file) =>
      glueSpots(file, readFileSync(file, 'utf8')).map((spot) => `${relative(root, file)}:${spot.line} ${spot.text}`))
    expect(spots, 'A fact glued with "·": say it in words (docs/design.md, "Facts are never glued")').toEqual([])
  })
  it('no file has more notes and hints under its fields than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(noteBaselineText) as Record<string, number>
    const { more, fewer } = compareBaseline(noteCounts(codeFiles), baseline)
    const added = more.map((file) => {
      const lines = noteSpots(file, codeFiles[file] ?? '').map((spot) => `  ${file}:${spot.line} ${spot.className}`)
      return `${file}: ${lines.length} notes, the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'An explanation under a field: put it into the "?" of its heading, a state into its FieldStrip (docs/design/fields.md, "An explanation is a \"?\"")').toEqual([])
    expect(fewer, 'Fewer notes than the baseline: run `npm run design-baseline` and commit web/src/note-baseline.json').toEqual([])
  })
  it('no settings screen puts more controls at the right of their names than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(rowBaselineText) as Record<string, number>
    const { more, fewer } = compareBaseline(rowCounts(rowFiles), baseline)
    const added = more.map((file) => {
      const lines = rowSpots(file, rowFiles[file] ?? '').map((spot) => `  ${file}:${spot.line}`)
      return `${file}: ${lines.length} rows, the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'A control at the right of its name: put it under the name with Field, only a switch keeps its line (docs/design.md, "Settings form")').toEqual([])
    expect(fewer, 'Fewer rows than the baseline: run `npm run design-baseline` and commit web/src/row-baseline.json').toEqual([])
  })
  it('no file names more element classes that no stylesheet has than the baseline, and the baseline is not above what is left', () => {
    const baseline = JSON.parse(unstyledBaselineText) as Record<string, number>
    const styled = styledClasses(sheets)
    const { more, fewer } = compareBaseline(unstyledCounts(markupFiles, styled), baseline)
    const added = more.map((file) => {
      const lines = unstyledSpots(file, markupFiles[file] ?? '', styled).map((spot) => `  ${file}:${spot.line} ${spot.className}`)
      return `${file}: ${lines.length} unstyled, the baseline allows ${baseline[file] ?? 0}\n${lines.join('\n')}`
    })
    expect(added, 'A class with no rule in any stylesheet: were its styles removed? Restore them or drop the class; a class that only names an element takes `npm run design-baseline` (docs/design/tokens.md, "Guards")').toEqual([])
    expect(fewer, 'Fewer unstyled classes than the baseline: run `npm run design-baseline` and commit web/src/unstyled-baseline.json').toEqual([])
  })
})
