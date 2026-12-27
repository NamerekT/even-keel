import { describe, expect, it } from 'vitest'
import { styledClasses, unstyledCounts, unstyledSpots } from './unstyledRules.js'

const styled = styledClasses({
  'a.css': '.card__head { gap: 4px; }\n/* .card__gone { } */\n.card:hover .card__title--big,\n.card__foot { content: ".card__quoted"; }',
})

describe('the classes of the markup with no rule in any stylesheet', () => {
  it('reads the classes of selectors, not of comments', () => {
    expect([...styled].sort()).toEqual(['card', 'card__foot', 'card__head', 'card__title--big'])
  })

  it('finds an element class no sheet names, with its line', () => {
    const source = 'export const A = () => (\n  <div className="card__head card__body">x</div>\n)'
    expect(unstyledSpots('A.tsx', source, styled)).toEqual([{ line: 2, className: 'card__body' }])
  })

  it('reads a class picked by a condition or kept in a variable', () => {
    const source = "const cls = on ? 'card__body card__body--on' : 'card__head'"
    expect(unstyledSpots('A.tsx', source, styled).map((spot) => spot.className)).toEqual(['card__body', 'card__body--on'])
  })

  it('skips the start of a built name, a selector and a comment', () => {
    const source = "// card__body\nconst cls = `card__head card__tip--${side}`\ndocument.querySelector('.card__body')"
    expect(unstyledSpots('A.tsx', source, styled)).toEqual([])
  })

  it('counts each class once per file and leaves a clean file out', () => {
    const files = { 'B.tsx': "['card__body', 'card__body', 'card__side']", 'A.tsx': "'card__head'" }
    expect(unstyledCounts(files, styled)).toEqual({ 'B.tsx': 2 })
  })
})
