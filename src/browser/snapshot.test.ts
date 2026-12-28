import { describe, expect, it } from 'vitest'
import { changesOf, linesOf, listed, parseSnapshot, partOf } from './snapshot.js'
import { MASK, Hidden } from './hidden.js'

const PAGE = `- generic [active] [ref=e1]:
  - 'heading "Hi: there" [level=1] [ref=e2]'
  - navigation [ref=e3]:
    - list [ref=e4]:
      - listitem [ref=e5]:
        - link "Home" [ref=e6] [cursor=pointer]:
          - /url: /a
      - listitem [ref=e7]:
        - 'link "It''s \\"quoted\\": yes" [ref=e8] [cursor=pointer]':
          - /url: /b
  - generic [ref=e9]:
    - text: Email
    - textbox "Email" [ref=e10]: "a: b"
  - 'button "Save: now" [disabled] [ref=e13]'
  - paragraph [ref=e14]: "Some text: here"
  - combobox [ref=e17]:
    - option "A"
    - option "B" [selected]
  - checkbox "chk" [checked] [ref=e18]
  - generic [ref=e19] [cursor=pointer]: click div
  - table [ref=e21]:
    - rowgroup [ref=e22]:
      - row [ref=e26]:
        - cell "Ann" [ref=e27]
        - cell [ref=e28]:
          - button "Edit" [ref=e29]
  - iframe [ref=e31]:
    - button "In frame" [ref=f1e2]
  - alert [ref=e32]: Oops`

const texts = (raw: string) => linesOf(parseSnapshot(raw)).map((line) => line.text)

describe('the short list of a page', () => {
  it('keeps what can be pressed and read, each on one line with its ref', () => {
    expect(texts(PAGE)).toEqual([
      'e2 heading "Hi: there"',
      'e3 navigation',
      'e6 link "Home"',
      `e8 link "It's \\"quoted\\": yes"`,
      'e10 textbox "Email" = "a: b"',
      'e13 button "Save: now" [disabled]',
      'Some text: here',
      'e17 combobox = "B" of A, B',
      'e18 checkbox "chk" [checked]',
      'e19 clickable "click div"',
      'e21 table',
      'row: Ann | e29 button "Edit"',
      'e31 iframe',
      'f1e2 button "In frame"',
      'e32 alert: Oops',
    ])
  })

  it('does not repeat the text a control is named by', () => {
    expect(texts('- link "Read more" [ref=e1] [cursor=pointer]:\n  - text: Read\n  - generic [ref=e2]: more')).toEqual(['e1 link "Read more"'])
  })

  it('gives a part of the page by its ref, with the addresses of links', () => {
    const part = partOf(parseSnapshot(PAGE), 'e3')!
    expect(linesOf([part], { urls: true }).map((line) => line.text)).toEqual(['e3 navigation', 'e6 link "Home" → /a', `e8 link "It's \\"quoted\\": yes" → /b`])
    expect(partOf(parseSnapshot(PAGE), 'e99')).toBeUndefined()
  })

  it('names what it cut', () => {
    const lines = linesOf(parseSnapshot(PAGE))
    const text = listed(lines, 60)
    expect(text.split('\n').slice(0, 2)).toEqual(['e2 heading "Hi: there"', 'e3 navigation'])
    expect(text).toMatch(/12 more lines not shown/)
  })

  it('leaves out the text of a label beside its field, not a text of its own', () => {
    expect(texts('- text: Q\n- textbox "Q" [ref=e1]\n- checkbox "Agree" [ref=e2]\n- text: Agree\n- text: Agree to all')).toEqual(['e1 textbox "Q"', 'e2 checkbox "Agree"', 'Agree to all'])
  })
})

describe('a line that is cut', () => {
  const long = 'Dear John Doe. '.repeat(20)
  const select = (names: string[]) => `- combobox "Country" [ref=e1]:\n${names.map((name) => `  - option "${name}"`).join('\n')}`
  const countries = Array.from({ length: 30 }, (_, index) => `Country ${index}`)

  it('says how to read it whole, when it has a ref', () => {
    expect(texts(`- textbox "Letter" [ref=e1]: ${long}`)[0]).toMatch(/… \(\d+ characters, tab_look in: e1 gives all\)$/)
    expect(texts(`- paragraph [ref=e2]: ${long}`)[0]).toMatch(/tab_look in: e2 gives all\)$/)
    expect(texts(`- text: ${long}`)[0]).toMatch(/… \(\d+ characters\)$/)
  })

  it('says so for a dropdown cut by the number of its options and by its length', () => {
    expect(texts(select(countries))[0]).toMatch(/Country 11 and 18 more \(tab_look in: e1 gives all\)$/)
    expect(texts(select(countries.slice(0, 5).map((name) => `${name} ${long.slice(0, 80)}`)))[0]).toMatch(/… \(\d+ characters, tab_look in: e1 gives all\)$/)
  })

  it('gives every option a line of its own when the dropdown is asked for, or only those the list hides', () => {
    const nodes = parseSnapshot(select(countries))
    const all = linesOf(nodes, { whole: true, options: 'all' }).map((line) => line.text)
    expect(all).toHaveLength(31)
    expect(all.slice(0, 2)).toEqual(['e1 combobox "Country", 30 options:', 'option "Country 0" in e1'])
    const hidden = linesOf(nodes, { whole: true, options: 'hidden' }).map((line) => line.text)
    expect(hidden).toHaveLength(19)
    expect(hidden[1]).toBe('option "Country 12" in e1')
  })

  it('keeps the options of a dropdown in a table row on lines of their own', () => {
    const raw = `- row [ref=e1]:\n  - cell "Ann" [ref=e2]\n${select(countries).replace('e1', 'e3').replace(/^/gm, '  ')}`
    const lines = linesOf(parseSnapshot(raw), { whole: true, options: 'hidden' }).map((line) => line.text)
    expect(lines[0]).not.toContain('Country 12')
    expect(lines).toContain('option "Country 29" in e3')
  })
})

describe('what changed between two lists', () => {
  const page = (body: string) => linesOf(parseSnapshot(body))

  it('tells the new, the gone and the changed by their refs', () => {
    const before = page('- button "Send" [ref=e1]\n- textbox "Name" [ref=e2]\n- paragraph [ref=e3]: Count 1')
    const after = page('- textbox "Name" [ref=e2]: Ann\n- paragraph [ref=e3]: Count 2\n- alert [ref=e4]: Saved')
    const changes = changesOf(before, after)
    expect(changes.added.map((line) => line.text)).toEqual(['e4 alert: Saved'])
    expect(changes.gone.map((line) => line.text)).toEqual(['e1 button "Send"'])
    expect(changes.changed.map((line) => line.text)).toEqual(['e2 textbox "Name" = "Ann"', 'Count 2'])
  })

  it('does not count a line drawn anew under another ref, but counts how many there were', () => {
    const footer = (at: number) => `- link "Imprint" [ref=e${at}]\n- link "Help" [ref=e${at + 1}]\n- row [ref=e${at + 2}]:\n  - cell [ref=e${at + 3}]:\n    - button "Edit" [ref=e${at + 4}]`
    expect(changesOf(page(footer(1)), page(footer(11)))).toEqual({ added: [], changed: [], gone: [], redrawn: 3 })
    expect(changesOf(page('- row [ref=e1]:\n  - button "Edit" [ref=e2]'), page('- row [ref=e1]:\n  - button "Edit" [ref=e9]'))).toMatchObject({ changed: [], redrawn: 1 })
    expect(changesOf(page('- paragraph [ref=e1]: Saved'), page('- paragraph [ref=e2]: Saved'))).toEqual({ added: [], changed: [], gone: [], redrawn: 0 })
  })

  it('still tells that one of two equal buttons is gone', () => {
    const changes = changesOf(page('- button "Delete" [ref=e1]\n- button "Delete" [ref=e2]'), page('- button "Delete" [ref=e3]'))
    expect(changes.gone.map((line) => line.text)).toEqual(['e2 button "Delete"'])
    expect(changes).toMatchObject({ added: [], changed: [], redrawn: 1 })
  })

  it('tells a text that names something like a ref as changed', () => {
    const changes = changesOf(page('- button "Model e1" [ref=e5]'), page('- button "Model e2" [ref=e6]'))
    expect(changes.added).toHaveLength(1)
    expect(changes.gone).toHaveLength(1)
  })

  it('counts equal texts without refs', () => {
    const changes = changesOf(page('- text: Row'), page('- text: Row\n- text: Row'))
    expect(changes.added).toHaveLength(1)
    expect(changes.gone).toEqual([])
  })
})

describe('hidden values', () => {
  const hidden = (...values: string[]) => {
    const all = new Hidden()
    values.forEach((value) => all.add(value))
    return all
  }

  it('go from the field, another element named by it, an address and an error', () => {
    const it = hidden('hun ter&2')
    const raw = '- textbox "Password" [ref=e1]: hun ter&2\n- textbox "Q hun ter&2" [ref=e2]'
    expect(linesOf(parseSnapshot(raw, (text) => it.scrub(text))).map((line) => line.text)).toEqual([`e1 textbox "Password" = "${MASK}"`, `e2 textbox "Q ${MASK}"`])
    expect(it.scrub('/login?p=hun%20ter%262&x=1')).toBe(`/login?p=${MASK}&x=1`)
    expect(it.scrub('/login?p=hun+ter%262')).toBe(`/login?p=${MASK}`)
  })

  it('go in base64, in lowercase percent digits and as JSON escapes (BTN-2686)', () => {
    const it = hidden('пароль/1')
    expect(it.scrub(`Basic ${Buffer.from('log:пароль/1').toString('base64')} end`)).toBe(`Basic ${MASK} end`)
    expect(it.scrub(`?p=${encodeURIComponent('пароль/1').toLowerCase()}&x`)).toBe(`?p=${MASK}&x`)
    expect(it.scrub('{"p":"\\u043f\\u0430\\u0440\\u043e\\u043b\\u044c\\/1"}')).toBe(`{"p":"${MASK}"}`)
  })

  it('are matched with the whitespace the tree collapses', () => {
    expect(hidden('a1  b2 ').scrub('x a1 b2')).toBe(`x ${MASK}`)
  })

  it('leave words alone when the value is a letter or two', () => {
    expect(hidden('a').scrub('a banana')).toBe(`${MASK} banana`)
  })

  it('hide every field when the page could not be asked', () => {
    const lines = linesOf(parseSnapshot('- textbox "Any" [ref=e1]: value', undefined, true))
    expect(lines[0]!.text).toBe(`e1 textbox "Any" = "${MASK}"`)
  })
})
