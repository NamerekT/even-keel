import { describe, expect, it } from 'vitest'
import { screenText, TerminalScreen } from './terminal-screen.js'

describe('screenText', () => {
  it('keeps plain lines and turns CRLF into one line break', () => {
    expect(screenText('first\r\nsecond\nthird')).toBe('first\nsecond\nthird')
  })

  it('drops colours, titles and cursor visibility', () => {
    expect(screenText('\u001b[?25l\u001b]0;title\u0007\u001b[36mhttps://example.com\u001b[39m\u001b[?25h')).toBe('https://example.com')
  })

  it('lets a lone carriage return overwrite the line from its start', () => {
    expect(screenText('Waiting.\rWaiting..\rWaiting...')).toBe('Waiting...')
    expect(screenText('Downloading 100%\rDone')).toBe('Doneloading 100%')
  })

  it('erases the line from the cursor, before it, or whole', () => {
    expect(screenText('Downloading 100%\r\u001b[KDone')).toBe('Done')
    expect(screenText('abcdef\u001b[3D\u001b[1K')).toBe('    ef')
    expect(screenText('abcdef\u001b[2K\rxy')).toBe('xy')
  })

  it('moves to a column, absolute or relative', () => {
    expect(screenText('abcdef\u001b[3Gx')).toBe('abxdef')
    expect(screenText('abcdef\u001b[GX')).toBe('Xbcdef')
    expect(screenText('abcdef\u001b[999D\u001b[2Cx')).toBe('abxdef')
    expect(screenText('ab\u001b[3Cx')).toBe('ab   x')
  })

  it('goes up over lines a CLI redraws and erases the screen below', () => {
    expect(screenText('keep\nold one\nold two\n\u001b[2A\u001b[Jnew')).toBe('keep\nnew')
    expect(screenText('one\ntwo\u001b[1A\rONE\u001b[1Bx')).toBe('ONE\ntwox')
    expect(screenText('one\ntwo\u001b[F1\u001b[E2')).toBe('1ne\n2wo')
  })

  it('restores a saved cursor', () => {
    expect(screenText('\u001b7spin -\u001b8spin \\\u001b[s\u001b[u')).toBe('spin \\')
    expect(screenText('\u001b[sstep 1\u001b[u\u001b[Kstep 2')).toBe('step 2')
  })

  // Windows's ConPTY places every line by its row and column instead of printing line breaks (BTN-2562).
  it('puts the cursor at a row and a column', () => {
    expect(screenText('title\u001b[3;2Htoken\u001b[m\u001b[5;1Hafter')).toBe('title\n\n token\n\nafter')
    expect(screenText('one\ntwo\u001b[HX\u001b[2fY')).toBe('Xne\nYwo')
    expect(screenText('abc\u001b[;3Hz')).toBe('abz')
  })

  it('clears everything on a full-screen erase', () => {
    expect(screenText('old\nscreen\u001b[2J\u001b[Hnew')).toBe('new')
  })

  it('takes backspaces and tabs like a terminal', () => {
    expect(screenText('ab\bc\tx')).toBe('ac      x')
  })

  it('waits for an escape cut between chunks', () => {
    const screen = new TerminalScreen()
    screen.write('Waiting.\u001b[99').write('9D\u001b').write('[JWaiting..\u001b')
    expect(screen.text()).toBe('Waiting..')
    screen.write('[31m!')
    expect(screen.text()).toBe('Waiting..!')
  })

  it('keeps only the last lines past its limit', () => {
    const screen = new TerminalScreen(3)
    screen.write('1\n2\n3\n4\n5\u001b[1A\rfour')
    expect(screen.text()).toBe('3\nfour\n5')
  })
})
