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
