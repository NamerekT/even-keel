import { mkdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { copy, read, record, syncFixture, write, type Copy } from './sync.fixture.js'

syncFixture()

const TONE = '- [tone](tone.md) — Short answers\n'
const HAND = '- [Tone](tone.md) — Short answers, but never curt: see the examples\n'

/** Two copies that both have the record `tone` and its line. */
async function pair(): Promise<{ a: Copy; b: Copy }> {
  const a = copy('a')
  const b = copy('b')
  await a.sync.start()
  write(a, 'tone.md', record('tone', 'Short answers'))
  await a.sync.sync()
  await b.sync.start()
  expect(read(b, 'MEMORY.md')).toBe(TONE)
  return { a, b }
}

describe('MemorySync: the lines of MEMORY.md (BTN-2429)', { timeout: 120_000 }, () => {
  it('keeps a line written by hand, here and on the other copy, through later syncs and edits of the body', async () => {
    const { a, b } = await pair()
    write(a, 'MEMORY.md', HAND)
    await a.sync.sync()
    expect(read(a, 'MEMORY.md')).toBe(HAND)
    await b.sync.sync()
    expect(read(b, 'MEMORY.md')).toBe(HAND)
    write(b, 'tone.md', record('tone', 'Short answers', 'Another body.'))
    await b.sync.sync()
    await a.sync.sync()
    expect(read(a, 'tone.md')).toContain('Another body.')
    expect([read(a, 'MEMORY.md'), read(b, 'MEMORY.md')]).toEqual([HAND, HAND])
  })

  it('brings a changed description into the line on both copies, over a line written by hand', async () => {
    const { a, b } = await pair()
    write(a, 'MEMORY.md', HAND)
    await a.sync.sync()
    await b.sync.sync()
    write(a, 'tone.md', record('tone', 'Long answers'))
    await a.sync.sync()
    await b.sync.sync()
    const described = '- [Tone](tone.md) — Long answers\n'
    expect([read(a, 'MEMORY.md'), read(b, 'MEMORY.md')]).toEqual([described, described])
  })

  it('takes the description when it and the line changed between two syncs, on one copy or on two', async () => {
    const { a, b } = await pair()
    write(a, 'tone.md', record('tone', 'Long answers'))
    write(a, 'MEMORY.md', HAND)
    await a.sync.sync()
    expect(read(a, 'MEMORY.md')).toBe('- [Tone](tone.md) — Long answers\n')
    write(b, 'MEMORY.md', '- [tone](tone.md) — written on b\n')
    await b.sync.sync()
    await a.sync.sync()
    expect([read(a, 'MEMORY.md'), read(b, 'MEMORY.md')]).toEqual(['- [Tone](tone.md) — Long answers\n', '- [Tone](tone.md) — Long answers\n'])
  })

  it('keeps on a copy that was away the line written after the description had changed', async () => {
    const { a, b } = await pair()
    write(a, 'tone.md', record('tone', 'Long answers'))
    await a.sync.sync()
    write(a, 'MEMORY.md', '- [tone](tone.md) — Long answers, by hand\n')
    await a.sync.sync()
    write(b, 'other.md', record('other', 'From b'))
    await b.sync.sync()
    expect(read(b, 'MEMORY.md')).toBe('- [tone](tone.md) — Long answers, by hand\n- [other](other.md) — From b\n')
  })

  it('keeps both lines two copies wrote by hand side by side', async () => {
    const { a, b } = await pair()
    write(a, 'pace.md', record('pace', 'Slow'))
    await a.sync.sync()
    await b.sync.sync()
    const pace = '- [pace](pace.md) — Slow\n'
    write(a, 'MEMORY.md', `${HAND}${pace}`)
    write(b, 'MEMORY.md', `${TONE}- [pace](pace.md) — Slow, by hand\n`)
    await a.sync.sync()
    await b.sync.sync()
    await a.sync.sync()
    const both = `${HAND}- [pace](pace.md) — Slow, by hand\n`
    expect([read(a, 'MEMORY.md'), read(b, 'MEMORY.md')]).toEqual([both, both])
  })

  it('keeps the lines of an index that was there before the first sync, into an empty network and into one with records', async () => {
    const a = copy('a')
    mkdirSync(a.folder)
    write(a, 'tone.md', record('tone', 'Short answers'))
    write(a, 'MEMORY.md', HAND)
    await a.sync.start()
    expect(read(a, 'MEMORY.md')).toBe(HAND)
    const b = copy('b')
    mkdirSync(b.folder)
    write(b, 'pace.md', record('pace', 'Slow'))
    write(b, 'MEMORY.md', '- [pace](pace.md) — Slow, by hand\n')
    await b.sync.start()
    expect(read(b, 'MEMORY.md')).toBe(`${HAND}- [pace](pace.md) — Slow, by hand\n`)
  })

  it('takes a description changed while the network was away', async () => {
    const { a } = await pair()
    write(a, 'MEMORY.md', HAND)
    await a.sync.sync()
    write(a, 'tone.md', record('tone', 'Long answers'))
    const offline = copy('a', `${a.folder}-nowhere.git`)
    expect((await offline.sync.sync()).reached).toBe(false)
    const back = copy('a')
    await back.sync.sync()
    expect(read(a, 'MEMORY.md')).toBe('- [Tone](tone.md) — Long answers\n')
  })
})
