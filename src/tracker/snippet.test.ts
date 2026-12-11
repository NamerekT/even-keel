import { describe, expect, it } from 'vitest'
import { plainOf, snippetOf, SNIPPET_LENGTH } from './snippet.js'

describe('the piece of a description the search bar shows (BTN-2096)', () => {
  it('is the text around the first match, cut at words, with an ellipsis where it is cut', () => {
    const before = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen. '
    const after = ' And then a long tail of words that goes on well past the end of the piece the bar has room for.'
    const text = `${before}The login form breaks.${after}`
    const piece = snippetOf(text, 'LOGIN')
    expect(piece).toContain('The login form breaks.')
    expect(piece.startsWith('…')).toBe(true)
    expect(piece.endsWith('…')).toBe(true)
    expect(piece.length).toBeLessThanOrEqual(SNIPPET_LENGTH + 2)
    const words = new Set(text.split(' '))
    expect(piece.slice(1, -1).split(' ').every((word) => words.has(word))).toBe(true)
  })

  it('is the start of the text when the text is not in it as typed', () => {
    expect(snippetOf('Short words only', 'login')).toBe('Short words only')
    const long = 'word '.repeat(40).trim()
    const piece = snippetOf(long, 'login')
    expect(piece.startsWith('word')).toBe(true)
    expect(piece.endsWith('…')).toBe(true)
  })

  it('reads Markdown as text: no links, marks, headings or line breaks', () => {
    expect(plainOf('## Steps\n\n1. Open **the [form](https://example.com/form)**\n- `npm test`\n> quoted')).toBe('Steps Open the form npm test quoted')
    expect(snippetOf('## Steps\n\nOpen the **login** form', 'login')).toBe('Steps Open the login form')
  })
})
