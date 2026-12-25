import { describe, expect, it } from 'vitest'
import type { MemoryFact } from '../record.js'
import { reindex, type IndexPast, type IndexVersion } from './reindex.js'

const fact = (name: string, description: string): MemoryFact => ({ name, description, type: 'project', body: 'Body.' })

/** A file without frontmatter, described by its first line. */
const guess = (name: string, description: string): MemoryFact => ({ ...fact(name, description), guessed: true })

const files = (...facts: MemoryFact[]) => new Map(facts.map((each) => [`${each.name}.md`, each]))

/** An earlier `MEMORY.md` with the descriptions the changed records had beside it. */
const version = (index: string, descriptions: Record<string, string> = {}): IndexVersion => ({
  lines: new Set(index.split('\n')),
  descriptions: new Map(Object.entries(descriptions)),
})
/** One machine: the last sync's version is the network's too. */
const synced = (index: string, descriptions: Record<string, string> = {}): IndexPast => {
  const last = version(index, descriptions)
  return { base: last, network: last }
}

describe('reindex', () => {
  it('drops a line the union merge doubled', () => {
    const text = '# Memory\n\n- [a](a.md) — first\n- [a](a.md) — first\n'
    expect(reindex(text, files(fact('a', 'first')))).toBe('# Memory\n\n- [a](a.md) — first\n')
  })

  it('drops the line of a file that is gone and keeps a person’s free lines', () => {
    const text = '# Memory\n\nKeep the tone short.\n- [a](a.md) — first\n- [gone](gone.md) — old\n- see [the docs](https://example.com/x.md)\n'
    expect(reindex(text, files(fact('a', 'first')))).toBe('# Memory\n\nKeep the tone short.\n- [a](a.md) — first\n- see [the docs](https://example.com/x.md)\n')
  })

  it('adds a line for a file without one, by file name', () => {
    expect(reindex('- [a](a.md) — first\n', files(fact('c', ''), fact('a', 'first'), fact('b', 'second')))).toBe(
      '- [a](a.md) — first\n- [b](b.md) — second\n- [c](c.md)\n',
    )
  })

  it('of two lines of one file keeps the one matching the frontmatter', () => {
    const text = '- [a](a.md) — old words\n- [Alpha](a.md) — new words\n- [b](b.md) — kept\n'
    expect(reindex(text, files(fact('a', 'new words'), fact('b', 'kept')))).toBe('- [Alpha](a.md) — new words\n- [b](b.md) — kept\n')
  })

  it('describes a line by a description that changed since the last sync, its link text kept', () => {
    const text = '# Memory\n- [Colour](colour.md) — the word is "teal"\n* [b](b.md) - old\n- [c](c.md)\n'
    const past = synced(text, { 'colour.md': 'the word is "teal"', 'b.md': 'older' })
    expect(reindex(text, files(fact('colour', 'the word is "violet"'), fact('b', 'new'), fact('c', 'third')), past)).toBe(
      '# Memory\n- [Colour](colour.md) — the word is "violet"\n* [b](b.md) — new\n- [c](c.md) — third\n',
    )
  })

  it('keeps a line written by hand while the description is the same, or its past is unknown (BTN-2429)', () => {
    const text = '- [a](a.md) — by hand, with more words\n'
    expect(reindex(text, files(fact('a', 'first')), synced('- [a](a.md) — first'))).toBe(text)
    expect(reindex(text, files(fact('a', 'first')))).toBe(text)
  })

  it('gives a changed description to a line edited by hand too, and to a file that had none before', () => {
    const text = '- [a](a.md) — by hand\n- [b](b.md) — why\n'
    const past = synced('- [a](a.md) — first\n- [b](b.md) — why', { 'a.md': 'first', 'b.md': '' })
    expect(reindex(text, files(fact('a', 'second'), fact('b', 'described')), past)).toBe('- [a](a.md) — second\n- [b](b.md) — described\n')
  })

  it('of the lines a union merge left keeps the one written since the last sync, not the old one beside it', () => {
    const old = '- [a](a.md) — first\n- [b](b.md) — mine'
    const text = '- [a](a.md) — by hand\n- [b](b.md) — mine\n- [a](a.md) — first\n- [b](b.md) — mine, longer\n'
    expect(reindex(text, files(fact('a', 'first'), fact('b', 'second')), synced(old))).toBe('- [a](a.md) — by hand\n- [b](b.md) — mine, longer\n')
    expect(reindex(text, files(fact('a', 'first'), fact('b', '')), synced(old))).toBe('- [a](a.md) — by hand\n- [b](b.md) — mine, longer\n')
  })

  it('takes the line another machine wrote with or after its change of the description', () => {
    const past: IndexPast = {
      base: version('- [a](a.md) — first', { 'a.md': 'first' }),
      network: version('- [a](a.md) — second, by hand'),
    }
    expect(reindex('- [a](a.md) — second, by hand\n', files(fact('a', 'second')), past)).toBe('- [a](a.md) — second, by hand\n')
    expect(reindex('- [a](a.md) — mine\n- [a](a.md) — second, by hand\n', files(fact('a', 'second')), past)).toBe('- [a](a.md) — second, by hand\n')
  })

  it('describes the line another machine left behind its change of the description', () => {
    const past: IndexPast = { base: version('- [a](a.md) — mine', { 'a.md': 'first' }), network: version('- [a](a.md) — mine') }
    expect(reindex('- [a](a.md) — mine\n', files(fact('a', 'second')), past)).toBe('- [a](a.md) — second\n')
  })

  it('describes the line by a description this copy changed over the network’s own change', () => {
    const past: IndexPast = {
      base: version('- [a](a.md) — first'),
      network: version('- [a](a.md) — second', { 'a.md': 'second' }),
    }
    expect(reindex('- [a](a.md) — second\n', files(fact('a', 'first')), past)).toBe('- [a](a.md) — first\n')
  })

  it('of the lines of two copies that meet for the first time keeps the network’s', () => {
    const past: IndexPast = { base: null, network: version('- [a](a.md) — theirs') }
    expect(reindex('- [a](a.md) — first\n- [a](a.md) — theirs\n', files(fact('a', 'first')), past)).toBe('- [a](a.md) — theirs\n')
  })

  it('never lets a line without a text win over one with it', () => {
    expect(reindex('- [a](a.md)\n- [a](a.md) — by hand\n', files(fact('a', 'first')), synced('- [a](a.md) — by hand'))).toBe('- [a](a.md) — by hand\n')
    expect(reindex('- [a](a.md)\n- [a](a.md) — by hand\n', files(fact('a', 'first')))).toBe('- [a](a.md) — by hand\n')
  })

  it('keeps the text of a linking line when the frontmatter has no description', () => {
    expect(reindex('- [a](a.md) — old\n- [b](b.md)\n', files(fact('a', ''), fact('b', '')))).toBe('- [a](a.md) — old\n- [b](b.md)\n')
  })

  it('gives the first line of a file without frontmatter only to a line without a text and to a new one', () => {
    const text = '- [a](a.md) — never on Friday\n- [b](b.md)\n'
    expect(reindex(text, files(guess('a', 'Deploy'), guess('b', 'Backup'), guess('c', 'Colours')))).toBe(
      '- [a](a.md) — never on Friday\n- [b](b.md) — Backup\n- [c](c.md) — Colours\n',
    )
  })

  it('of several lines of a file without a description keeps the one a person explained', () => {
    expect(reindex('- [a](a.md)\n- [a](a.md) — why\n', files(fact('a', '')))).toBe('- [a](a.md) — why\n')
    expect(reindex('- [a](a.md) — Deploy\n- [a](a.md) — why\n', files(guess('a', 'Deploy')))).toBe('- [a](a.md) — why\n')
    expect(reindex('See [a](a.md)\n- [a](a.md) — why\n', files(fact('a', '')))).toBe('See [a](a.md)\n')
  })

  it('leaves a person’s line about a record as it is', () => {
    const text = 'Read [a](a.md) before b.\n- [a](a.md) and more words\n'
    expect(reindex(text, files(fact('a', 'first'), fact('b', 'second')))).toBe(
      'Read [a](a.md) before b.\n- [b](b.md) — second\n',
    )
  })

  it('keeps blank lines between sections and builds an index from nothing', () => {
    expect(reindex('# A\n\n# B\n\n', files())).toBe('# A\n\n# B\n')
    expect(reindex('', files(fact('a', 'first')))).toBe('- [a](a.md) — first\n')
    expect(reindex('', files())).toBe('')
  })
})
