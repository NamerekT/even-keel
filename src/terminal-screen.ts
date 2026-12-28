/**
 * A whole escape: CSI (`ESC[…<final>`), OSC (`ESC]…BEL` or `ESC]…ESC\`) or a two-character one (`ESC7`, `ESC(B`). The
 * byte ranges are ECMA-48's: parameters 0x30–0x3F, intermediates 0x20–0x2F, a CSI's final 0x40–0x7E, a two-character
 * escape's final 0x30–0x7E but `[` and `]`, which start a CSI and an OSC.
 */
const ESCAPE = /^\u001b(?:\[([\x30-\x3f]*)[\x20-\x2f]*([\x40-\x7e])|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[\x20-\x2f]*[\x30-\x5a\x5c\x5e-\x7e])/
/** The start of an escape the next chunk will finish. */
const UNFINISHED = /^\u001b(?:\[[\x30-\x3f]*[\x20-\x2f]*|\][^\u0007\u001b]*\u001b?|[\x20-\x2f]*)$/
const TAB = 8
const MAX_LINES = 1000

/**
 * The text a terminal would show after a CLI's output: `\r` returns to the line's start, cursor moves and erases
 * (`ESC[…A/B/C/D/E/F/G/H/K/J`, save and restore) redraw what is already there, so a spinner stays one line; colours and
 * other escapes are dropped. Fed chunk by chunk, it keeps an escape cut between two chunks until the rest comes.
 */
export class TerminalScreen {
  private lines: string[][] = [[]]
  private row = 0
  private col = 0
  private saved = { row: 0, col: 0 }
  private pending = ''

  constructor(private readonly maxLines = MAX_LINES) {}

  write(chunk: string): this {
    const text = this.pending + chunk
    this.pending = ''
    let at = 0
    while (at < text.length) {
      const char = text[at]!
      if (char === '\u001b') {
        const rest = text.slice(at)
        const escape = ESCAPE.exec(rest)
        if (escape !== null) {
          this.escape(escape[0], escape[1], escape[2])
          at += escape[0].length
          continue
        }
        if (UNFINISHED.test(rest)) {
          this.pending = rest
          break
        }
        at += 1
        continue
      }
      const point = text.codePointAt(at)!
      const glyph = String.fromCodePoint(point)
      at += glyph.length
      if (glyph === '\n') this.moveTo(this.row + 1, 0)
      else if (glyph === '\r') this.col = 0
      else if (glyph === '\b') this.col = Math.max(0, this.col - 1)
      else if (glyph === '\t') this.col = (Math.floor(this.col / TAB) + 1) * TAB
      else if (point >= 0x20 && point !== 0x7f) this.put(glyph)
    }
    return this
  }

  text(): string {
    return this.lines.map((line) => line.join('').trimEnd()).join('\n')
  }

  private put(glyph: string): void {
    const line = this.lines[this.row]!
    while (line.length < this.col) line.push(' ')
    line[this.col] = glyph
    this.col += 1
  }

  private moveTo(row: number, col: number): void {
    this.row = Math.max(0, row)
    this.col = Math.max(0, col)
    while (this.lines.length <= this.row) this.lines.push([])
    const over = this.lines.length - this.maxLines
    if (over > 0) {
      this.lines.splice(0, over)
      this.row = Math.max(0, this.row - over)
      this.saved = { ...this.saved, row: Math.max(0, this.saved.row - over) }
    }
  }

  private escape(whole: string, params: string | undefined, final: string | undefined): void {
    if (final === undefined) {
      if (whole === '\u001b7') this.saved = { row: this.row, col: this.col }
      else if (whole === '\u001b8') this.moveTo(this.saved.row, this.saved.col)
      return
    }
    if (params?.startsWith('?')) return
    const first = Number.parseInt(params?.split(';')[0] ?? '', 10)
    const count = Number.isNaN(first) || first === 0 ? 1 : first
    const mode = Number.isNaN(first) ? 0 : first
    const line = this.lines[this.row]!
    switch (final) {
      case 'A': return this.moveTo(this.row - count, this.col)
      case 'B': return this.moveTo(this.row + count, this.col)
      case 'C': return this.moveTo(this.row, this.col + count)
      case 'D': return this.moveTo(this.row, this.col - count)
      case 'E': return this.moveTo(this.row + count, 0)
      case 'F': return this.moveTo(this.row - count, 0)
      case 'G': return this.moveTo(this.row, count - 1)
      case 'H':
      case 'f': {
        const column = Number.parseInt(params?.split(';')[1] ?? '', 10)
        return this.moveTo(count - 1, Number.isNaN(column) || column === 0 ? 0 : column - 1)
      }
      case 's': this.saved = { row: this.row, col: this.col }; return
      case 'u': return this.moveTo(this.saved.row, this.saved.col)
      case 'K':
        if (mode === 0) line.length = Math.min(line.length, this.col)
        else if (mode === 1) line.splice(0, Math.min(line.length, this.col + 1), ...Array<string>(Math.min(line.length, this.col + 1)).fill(' '))
        else line.length = 0
        return
      case 'J':
        if (mode === 0) {
          line.length = Math.min(line.length, this.col)
          this.lines.length = this.row + 1
        } else if (mode === 1) {
          for (let row = 0; row < this.row; row += 1) this.lines[row] = []
          line.splice(0, Math.min(line.length, this.col + 1), ...Array<string>(Math.min(line.length, this.col + 1)).fill(' '))
        } else {
          this.lines = [[]]
          this.moveTo(0, 0)
        }
        return
      default:
    }
  }
}

/** The text a terminal would show after the whole output. */
export function screenText(output: string): string {
  return new TerminalScreen().write(output).text()
}
