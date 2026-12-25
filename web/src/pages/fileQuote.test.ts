// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { findInFile, QUOTE_CHARS, selectedInFile } from './fileQuote.js'

const boxOf = (html: string, className: string): HTMLElement => {
  const box = document.createElement('div')
  box.className = className
  box.innerHTML = html
  document.body.replaceChildren(box)
  return box
}
const code = (text: string) => {
  const box = boxOf('<pre class="file-view__numbers" style="user-select: none">1\n2</pre><pre class="file-view__lines"></pre>', 'file-view file-view--code')
  box.lastElementChild!.append(document.createTextNode(text))
  return box
}
const markdown = (text: string) => boxOf(renderToStaticMarkup(createElement(SessionMarkdown, { text, lines: true })), 'file-view file-view--markdown')

/** From the first letter of `from` to the last one of `to`, each in the text node that holds it. */
const rangeOf = (box: HTMLElement, from: string, to = from): Range => {
  const walker = document.createTreeWalker(box.querySelector('.file-view__lines') ?? box, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let open = false
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!open && node.data.includes(from)) {
      range.setStart(node, node.data.indexOf(from))
      open = true
    }
    if (open && node.data.includes(to)) {
      range.setEnd(node, node.data.indexOf(to) + to.length)
      return range
    }
  }
  throw new Error(`no "${from}"…"${to}"`)
}
const source = (box: HTMLElement, range: Range) => selectedInFile(range, range.toString(), box, 'preview', false)
const lines = (text: string, from: string, to?: string) => {
  const box = markdown(text)
  const found = selectedInFile(rangeOf(box, from, to), 'words', box, 'preview', true)!
  return [found.from, found.to]
}

const CODE = 'const a = 1\n\n  if (a) {\n    run()\n  }\n\n\nend()\n'

it('gives code word for word, with its exact lines and the indent of the first', () => {
  const box = code(CODE)
  expect(source(box, rangeOf(box, 'if', 'end()'))).toEqual({ quote: '  if (a) {\n    run()\n  }\n\n\nend()', from: 3, to: 8, start: 8 })
  expect(source(box, rangeOf(box, '(a)'))).toMatchObject({ quote: '(a)', from: 3, to: 3 })
})

it('leaves out the blank lines at the edges of a selection, and what stands outside the text', () => {
  const box = code(CODE)
  expect(source(box, rangeOf(box, '\n\n  if (a) {', '{\n'))).toMatchObject({ quote: '  if (a) {', from: 3, to: 3 })
  const whole = document.createRange()
  whole.selectNodeContents(box)
  expect(source(box, whole)).toMatchObject({ quote: CODE.trimEnd(), from: 1, to: 8, start: 0 })
  expect(source(box, rangeOf(box, '\n\n  '))).toBeNull()
})

it('counts the lines of a file of Windows and quotes it without its returns', () => {
  const box = code('one\r\ntwo\r\nthree')
  expect(source(box, rangeOf(box, 'two', 'three'))).toMatchObject({ quote: 'two\nthree', from: 2, to: 3 })
})

it('keeps only the start of a very long quote, its lines whole', () => {
  const box = code('x'.repeat(99).concat('\n').repeat(300))
  const range = document.createRange()
  range.selectNodeContents(box.lastElementChild!)
  const found = source(box, range)!
  expect(found).toMatchObject({ from: 1, to: 300, cut: true })
  expect(found.quote).toHaveLength(QUOTE_CHARS)
})

const PAGE = `# Title

First paragraph
goes on.

Second one.

- alone
- with a list
  - inside
  - deeper

  after it

\`\`\`ts
one()
two()
\`\`\`

| a | b |
| - | - |
| cell | dell |

    indented
    code
`

it('knows the lines of rendered markdown to the paragraph, the item and the row', () => {
  expect(lines(PAGE, 'Title')).toEqual([1, 1])
  expect(lines(PAGE, 'goes on')).toEqual([3, 4])
  expect(lines(PAGE, 'paragraph', 'Second')).toEqual([3, 6])
  expect(lines(PAGE, 'alone')).toEqual([8, 8])
  expect(lines(PAGE, 'deeper')).toEqual([11, 11])
  expect(lines(PAGE, 'after it')).toEqual([13, 13])
  expect(lines(PAGE, 'cell', 'dell')).toEqual([22, 22])
})

it('does not count what an item holds under its own words', () => {
  expect(lines('- outer\n  words\n  - inside\n- next', 'outer')).toEqual([1, 2])
  expect(lines('- outer\n  - inside\n- next', 'outer', 'inside')).toEqual([1, 2])
})

it('knows the exact lines of code in a markdown, fenced or indented', () => {
  expect(lines(PAGE, 'two()')).toEqual([17, 17])
  expect(lines(PAGE, 'one()', 'two()')).toEqual([16, 17])
  expect(lines(PAGE, 'indented')).toEqual([24, 24])
  expect(lines('```\nnever\nclosed', 'closed')).toEqual([3, 3])
})

it('ends at the paragraph selected by a triple click, not at the next one', () => {
  const box = markdown('One.\n\nTwo.')
  const range = rangeOf(box, 'One.')
  range.setEnd(box.querySelectorAll('p')[1]!, 0)
  expect(selectedInFile(range, 'One.', box, 'preview', true)).toEqual({ quote: 'One.', from: 1, to: 1, start: 0 })
})

it('finds a quote again by its nearest place, and tells when it is gone', () => {
  const box = code('run()\nstop()\nrun()\nstop()\n')
  const at = (start: number) => findInFile('run()', start, box)!.startOffset
  expect([at(0), at(4), at(9), at(40)]).toEqual([0, 0, 13, 13])
  expect(findInFile('walk()', 0, box)).toBeNull()
})

it('finds a quote of several paragraphs of a markdown', () => {
  const box = markdown(PAGE)
  const range = rangeOf(box, 'paragraph', 'Second')
  const { start } = selectedInFile(range, range.toString(), box, 'preview', true)!
  expect(findInFile('paragraph goes on.\n\nSecond', start, box)!.toString()).toBe(range.toString())
})
