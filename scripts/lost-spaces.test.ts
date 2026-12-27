import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { lostSpaces } from './lost-spaces.ts'

const root = new URL('..', import.meta.url)

/** Tracked and new files alike, so a file is checked before its first commit. */
const sources = (): string[] =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.ts', '*.tsx'], { cwd: fileURLToPath(root), encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\0')
    .filter((path) => path !== '' && existsSync(new URL(path, root)))

describe('the spacing of TypeScript sources', () => {
  it('loses no space after a comma or a colon, or around =', () => {
    const found = sources().flatMap((path) => lostSpaces(path, readFileSync(new URL(path, root), 'utf8')))
    expect(found, 'An edit ate a space: put it back.').toEqual([])
  }, 60_000)

  it.each([
    ['const gate =await Gate.on(page)', 'no space after ='],
    ["const routes = { '/style.css':(_req: Request) => 1 }", 'no space after :'],
    ['let shown: { state: View,cards: Card[] }', 'no space after ,'],
    ["it('refuses', (given,never) => given)", 'no space after ,'],
    ['const a= 1', 'no space before ='],
    ['const a = <p title={f(1,2)} />', 'no space after ,'],
    ['const a = `${f(1,2)}`', 'no space after ,'],
  ])('is red on %s', (code, what) => {
    expect(lostSpaces('a.tsx', `${code}\n`)).toEqual([`a.tsx:1: ${what}: ${code}`])
  })

  it('leaves strings, templates, regular expressions, comments and JSX alone', () => {
    const code = [
      "const a = 'x,y:z=1'",
      'const b = `x,y:z=${a}`',
      'const c = /x,y:z=1/',
      '// x,y:z=1',
      '/** {@link a} x,y:z=1 */',
      'const d = <a href="x,y:z=1" title={a}>x,y:z=1</a>',
      'const e = <T,>(x: T) => x',
      'const [, f] = [a,]',
      'if (a <= b && a >= b && a !== b) a += 1',
      'switch (a) {\r\n  case b:\r\n    break\r\n}',
    ]
    expect(lostSpaces('a.tsx', code.join('\r\n'))).toEqual([])
  })
})
