import { describe, expect, it } from 'vitest'
import { quoteBlock, quoteParts, withQuote } from './chatQuote.js'

/** The text with `|` where the caret stands. */
function placed(text: string, caret: number): string {
  return `${text.slice(0, caret)}|${text.slice(caret)}`
}

function quoted(marked: string, selected: string): string {
  const at = marked.indexOf('|')
  const next = withQuote(marked.replace('|', ''), at, quoteBlock(selected)!)
  return placed(next.text, next.caret)
}

describe('quoteBlock', () => {
  it('puts "> " before each line, word for word', () => {
    expect(quoteBlock('Run the tests first')).toBe('> Run the tests first')
  })

  it('keeps several paragraphs one quote, a blank line inside as a bare ">"', () => {
    expect(quoteBlock('First point.\n\n\nSecond point:\n- a\n- b')).toBe('> First point.\n>\n> Second point:\n> - a\n> - b')
  })

  it('drops the blank lines and spaces around the selection and Windows line ends', () => {
    expect(quoteBlock('\n  One  \r\n  Two\t\n\n')).toBe('> One\n>   Two')
  })

  it('gives nothing for a selection of blanks', () => {
    expect(quoteBlock(' \n\t\n')).toBeNull()
  })
})

describe('withQuote', () => {
  it('fills an empty field with the quote and a line for the answer', () => {
    expect(quoted('|', 'point')).toBe('> point\n\n|')
  })

  it('puts the quote on an empty line', () => {
    expect(quoted('Thanks.\n\n|\n\nLater.', 'point')).toBe('Thanks.\n\n> point\n\n|\n\nLater.')
  })

  it('puts the quote on the next line at the end of a line', () => {
    expect(quoted('Thanks.|', 'point')).toBe('Thanks.\n\n> point\n\n|')
  })

  it('breaks a line between words, the answer between its parts', () => {
    expect(quoted('Fine so far |but this', 'point')).toBe('Fine so far\n\n> point\n\n|\n\nbut this')
  })

  it('breaks a line inside a word', () => {
    expect(quoted('Fi|ne', 'point')).toBe('Fi\n\n> point\n\n|\n\nne')
  })

  it('moves a whole line under the quote from its start', () => {
    expect(quoted('Thanks.\n|Later.', 'point')).toBe('Thanks.\n\n> point\n\n|\n\nLater.')
  })

  it('adds no blank line on top at the very start of the text', () => {
    expect(quoted('|Later.', 'point')).toBe('> point\n\n|\n\nLater.')
  })

  it('adds no blank line where one stands already', () => {
    expect(quoted('Thanks.\n\n|Later.', 'point')).toBe('Thanks.\n\n> point\n\n|\n\nLater.')
    expect(quoted('Thanks.|\n\nLater.', 'point')).toBe('Thanks.\n\n> point\n\n|\n\nLater.')
    expect(quoted('Thanks.|\nLater.', 'point')).toBe('Thanks.\n\n> point\n\n|\n\nLater.')
  })

  it('takes two quotes in a row from the answer line', () => {
    const first = withQuote('', 0, quoteBlock('one')!)
    const second = withQuote(first.text, first.caret, quoteBlock('two')!)
    expect(placed(second.text, second.caret)).toBe('> one\n\n> two\n\n|')
  })

  it('quotes several lines at once', () => {
    expect(quoted('Thanks.|', 'a\n\nb')).toBe('Thanks.\n\n> a\n>\n> b\n\n|')
  })

  it('keeps trailing blank lines of the text below the answer', () => {
    expect(quoted('Thanks.|\n\n', 'point')).toBe('Thanks.\n\n> point\n\n|\n\n')
  })
})

describe('quoteParts', () => {
  it('cuts a message into quotes and the words around them', () => {
    expect(quoteParts('> one\n>\n> two\n\nYes.\n\n> three\n\nNo.')).toEqual([
      { quote: true, text: 'one\n\ntwo' },
      { quote: false, text: 'Yes.' },
      { quote: true, text: 'three' },
      { quote: false, text: 'No.' },
    ])
  })

  it('leaves a message without quotes whole', () => {
    expect(quoteParts('Plain\n\ntext')).toEqual([{ quote: false, text: 'Plain\n\ntext' }])
  })
})
