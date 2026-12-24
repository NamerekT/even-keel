import { describe, expect, it } from 'vitest'
import { DEFAULT_RISKY, isRisky } from '../../../src/browser/risky.js'
import { fits, foundTag, orderedTags, rowsTaken, sameTag, tagsOf, withTag } from './tagRows.js'

const byButton = (word: string, label: string) => isRisky(label, [word])

describe('the order of the tags', () => {
  it('puts own words first as they are stored, then the factory ones by the alphabet of the page', () => {
    const values = ['mine', 'send', 'купить', 'older', 'buy', 'аванс']
    const names = (language: string) => orderedTags(values, ['send', 'buy', 'купить'], language).map((tag) => tag.name)
    expect(names('en')).toEqual(['mine', 'older', 'аванс', 'buy', 'send', 'купить'])
    expect(names('ru')).toEqual(['mine', 'older', 'аванс', 'купить', 'buy', 'send'])
  })

  it('keeps the order of the setting where there is no factory list, and the place of each value in it', () => {
    expect(orderedTags(['v2', 'v1'], undefined, 'en')).toEqual([{ name: 'v2', at: 0 }, { name: 'v1', at: 1 }])
  })

  it('reads no tag from a blank line', () => {
    expect(tagsOf(' a \n\n b')).toEqual(['a', 'b'])
    expect(tagsOf('')).toEqual([])
  })
})

describe('a new tag', () => {
  it('goes first', () => expect(withTag(['b', 'a'], 'c', undefined)).toEqual(['c', 'b', 'a']))

  it.each(['buy', 'send', 'sign'])('%s taken off and added again is the factory list as it was', (word) => {
    const factory = ['buy', 'send', 'sign']
    expect(withTag(factory.filter((each) => each !== word), word, factory)).toEqual(factory)
  })

  it('of the factory list goes past the own ones', () => {
    expect(withTag(['mine', 'send'], 'buy', ['buy', 'send'])).toEqual(['mine', 'buy', 'send'])
    expect(withTag(['mine'], 'buy', ['buy', 'send'])).toEqual(['mine', 'buy'])
  })
})

describe('the search', () => {
  it('finds a part of a word in any case', () => {
    expect(foundTag('Release 2', 'LEASE')).toBe(true)
    expect(foundTag('v0.4', 'v0.5')).toBe(false)
  })

  it('finds a button word by the text of the button it catches', () => {
    expect(DEFAULT_RISKY.filter((word) => foundTag(word, 'Оплатить заказ', byButton))).toEqual(['оплат*'])
    expect(foundTag('pay', 'Pay now', byButton)).toBe(true)
    expect(foundTag('pay', 'Payment', byButton)).toBe(false)
  })

  it('knows an exact repeat whatever its case and spaces', () => {
    expect(sameTag('Send', ' send ')).toBe(true)
    expect(sameTag('send', 'sen')).toBe(false)
  })
})

describe('the rows of the tags', () => {
  it('counts them as they wrap', () => {
    expect(rowsTaken([], 100, 6)).toBe(0)
    expect(rowsTaken([47, 47], 100, 6)).toBe(1)
    expect(rowsTaken([47, 48], 100, 6)).toBe(2)
    expect(rowsTaken([300, 10], 100, 6)).toBe(2)
  })

  it('leaves the button its place at the end of the last row', () => {
    const tags = Array.from({ length: 10 }, () => 47)
    expect(fits(tags, 40, 100, 6, 2)).toBe(3)
    expect(fits(tags, 60, 100, 6, 2)).toBe(2)
    expect(fits(tags.slice(0, 3), 40, 100, 6, 2)).toBe(3)
  })
})
