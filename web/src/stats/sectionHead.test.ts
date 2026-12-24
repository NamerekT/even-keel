import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Section } from './common.js'

const count = createElement('span', { className: 'stats-section__count' }, 7)
const props = { title: 'Steps', help: 'How steps are counted', aside: count, remark: 'a joke', children: null }

/** The order of the head's parts by where each class first stands in the markup. */
const order = (html: string) =>
  ['ui-card__title', 'stats-section__count', 'class="help', 'stats-remark']
    .map((mark) => [mark, html.indexOf(mark)] as const)
    .sort((a, b) => a[1] - b[1])
    .map(([mark, at]) => (at === -1 ? `${mark} is missing` : mark))

describe('the head of a /stats section (EKR-262)', () => {
  const expected = ['ui-card__title', 'stats-section__count', 'class="help', 'stats-remark']

  it('a section that folds has the count right after its title and the help after the count', () => {
    const html = renderToStaticMarkup(createElement(Section, { ...props, fold: { open: false, onToggle: () => {} } }))
    expect(order(html)).toEqual(expected)
  })

  it('a section that does not fold keeps the same order', () => {
    expect(order(renderToStaticMarkup(createElement(Section, props)))).toEqual(expected)
  })
})
