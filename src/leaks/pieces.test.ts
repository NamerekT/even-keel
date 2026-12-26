import { describe, expect, it } from 'vitest'
import { codePieces, indexPieces, markdownPieces } from './pieces.js'

const named = (path: string, text: string) => codePieces(path, text)?.map(({ name, line, lines }) => [name, line, lines])
const body = (count: number, indent = '  ') => Array.from({ length: count }, (_, at) => `${indent}run(${at})`).join('\n')

describe('codePieces', () => {
  it('takes the declarations of a TypeScript file, the biggest first, without the comment over the next one', () => {
    const text = `import { a } from './a.js'\n\nconst LIMIT = 5\n\nexport function small(): void {\n${body(2)}\n}\n\n/**\n * The big one.\n */\nexport async function big(\n  a: string,\n): Promise<void> {\n${body(9)}\n}\n\nstart()\n`
    expect(named('src/a.ts', text)).toEqual([
      ['big', 13, 13],
      ['small', 5, 4],
      ['LIMIT', 3, 1],
    ])
  })

  it('keeps a template text at the left edge inside its declaration', () => {
    const text = `const SQL = \`\nselect a\nfrom b\n\`\n\nfunction next() {\n${body(1)}\n}\n`
    expect(named('a.ts', text)).toEqual([
      ['SQL', 1, 4],
      ['next', 6, 3],
    ])
  })

  it("names a test file's blocks by their titles", () => {
    const text = `describe('the cart', () => {\n${body(4)}\n})\n\nit.each([1])("adds one", () => {\n${body(1)}\n})\n`
    expect(named('a.test.ts', text)).toEqual([
      ['the cart', 1, 6],
      ['adds one', 8, 3],
    ])
  })

  it('goes inside a class that is most of the file, naming its members', () => {
    const text = `export class Cart {\n  private readonly rows: Row[] = []\n\n  constructor(private readonly deps: Deps) {\n${body(3, '    ')}\n  }\n\n  /** Adds. */\n  async add(row: Row): Promise<void> {\n${body(6, '    ')}\n  }\n}\n\nfunction helper() {}\n`
    expect(named('a.ts', text)?.slice(0, 2)).toEqual([
      ['Cart.add', 11, 8],
      ['Cart.constructor', 4, 5],
    ])
  })

  it('leaves whole a declaration of single lines', () => {
    const text = `export const en = {\n  ...OTHER,\n  'a.b': () => 'x',\n  'a.c': (p: { x: string }) => p.x,\n  'a.d': () => 'y',\n}\n`
    expect(named('en.ts', text)).toEqual([['en', 1, 6]])
  })

  it('reads a C# class inside a namespace, braces on their own lines', () => {
    const text = `using System;\n\nnamespace Shop\n{\n    public class Cart\n    {\n        public int Total { get; set; }\n\n        public decimal Sum(int a)\n        {\n${body(4, '            ')}\n        }\n\n        private static void Clear()\n        {\n${body(2, '            ')}\n        }\n    }\n}\n`
    expect(named('Cart.cs', text)?.slice(0, 2)).toEqual([
      ['Shop.Cart.Sum', 9, 7],
      ['Shop.Cart.Clear', 17, 5],
    ])
  })

  it('reads Python, Go, Rust, shell, SQL and CSS', () => {
    expect(named('a.py', `import os\n\n@cached\ndef load(path):\n    a = 1\n\n    return a\n\n\nclass Shop:\n    pass\n`)).toEqual([
      ['load', 4, 4],
      ['Shop', 10, 2],
    ])
    expect(named('a.go', `package a\n\nfunc (c *Cart) Sum(a int) int {\n\treturn a\n}\n\ntype Row struct {\n\tA int\n\tB int\n}\n`)).toEqual([
      ['Row', 7, 4],
      ['Sum', 3, 3],
    ])
    expect(named('a.rs', `impl Cart for Shop {\n    fn a() {}\n}\n\npub(crate) async fn load() {\n    a();\n    b();\n}\n`)).toEqual([
      ['load', 5, 4],
      ['impl Cart for Shop', 1, 3],
    ])
    expect(named('a.sh', `set -e\n\nbuild() {\n  a\n}\n`)).toEqual([['build', 3, 3]])
    expect(named('a.sql', `CREATE TABLE IF NOT EXISTS carts (\n  id int\n);\n\ncreate or replace view sums as\nselect 1;\n`)).toEqual([
      ['carts', 1, 3],
      ['sums', 5, 2],
    ])
    expect(named('a.css', `/* The cart */\n\n.cart,\n.cart--open {\n  a: b;\n}\n\n@media (max-width: 760px) {\n  .cart {\n    a: b;\n  }\n\n  .row {\n    a: b;\n  }\n}\n`)).toEqual([
      ['@media (max-width: 760px)', 8, 9],
      ['.cart', 3, 4],
    ])
  })

  it('reads a file with CRLF line ends as one with LF', () => {
    expect(named('a.ts', 'function a() {\r\n  b()\r\n}\r\n')).toEqual([['a', 1, 3]])
  })

  it('says it cannot split a language it does not know, or a file without declarations', () => {
    expect(codePieces('a.vue', '<template>\n</template>\n')).toBeNull()
    expect(codePieces('a.ts', 'run()\n')).toBeNull()
  })
})

describe('markdownPieces', () => {
  it('takes the sections with their lines and bytes, a # in a code block being none', () => {
    const text = 'intro\n\n# Rules\nна «ты»\n\n```sh\n# not a heading\n```\n## Small\nx\n'
    expect(markdownPieces(text)).toEqual([
      { name: 'Rules', line: 3, lines: 6, bytes: Buffer.byteLength('# Rules\nна «ты»\n\n```sh\n# not a heading\n```\n') },
      { name: 'Small', line: 9, lines: 2, bytes: 11 },
      { name: '', line: 1, lines: 2, bytes: 7 },
    ])
  })

  it('has no sections for a text with no headings', () => {
    expect(markdownPieces('just a text\n')).toBeNull()
  })
})

describe('indexPieces', () => {
  it('takes the records of the index with the files they lead to, the longest first', () => {
    const text = '- [Short](a.md) — x\n- [Long one](topics/b%20c.md) — a long line of words\n  and its second line\n- no link at all\n\ntext\n'
    expect(indexPieces(text)).toEqual([
      { name: 'Long one', line: 2, lines: 2, bytes: Buffer.byteLength('- [Long one](topics/b%20c.md) — a long line of words\n  and its second line\n'), file: 'topics/b c.md' },
      { name: 'Short', line: 1, lines: 1, bytes: Buffer.byteLength('- [Short](a.md) — x\n'), file: 'a.md' },
      { name: 'no link at all', line: 4, lines: 1, bytes: 17 },
    ])
  })

  it('names no file for a link out of the folder or to the web', () => {
    const files = indexPieces('- [a](../secret.md)\n- [b](https://example.com/b.md)\n- [c](/etc/c.md)\n- [d](C:/d.md)\n- [e](./e.md#part)\n')?.map((piece) => piece.file)
    expect(files).toEqual([undefined, undefined, 'e.md', undefined, undefined])
  })
})
