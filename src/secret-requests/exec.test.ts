import { describe, expect, it } from 'vitest'
import { hookRouteOf } from '../link/hooks.js'
import { Scrubber, SECRET_USE_PATH, secretNames, substitute } from './exec.js'

const values = new Map([
  ['api-key', 's3cr3t-value'],
  ['short', 'abc'],
])

const scrubbed = (chunks: string[], over = values): string => {
  const scrubber = new Scrubber(over)
  return Buffer.concat([...chunks.map((chunk) => scrubber.push(Buffer.from(chunk))), scrubber.end()]).toString()
}

describe('ek-secret exec (BTN-2077)', () => {
  it('finds each name once and puts its value in place of every placeholder', () => {
    const args = ['curl', '-H', 'Authorization: Bearer {{secret:api-key}}', 'https://example.com/?k={{secret:short}}&again={{secret:api-key}}']
    expect(secretNames(args)).toEqual(['api-key', 'short'])
    expect(substitute(args, values)).toEqual(['curl', '-H', 'Authorization: Bearer s3cr3t-value', 'https://example.com/?k=abc&again=s3cr3t-value'])
    expect(secretNames(['echo', '{{secret:}}', '{{secret:a b}}'])).toEqual([])
  })

  it("masks a value in the output, one split between chunks too, and lets the rest through as it came", () => {
    expect(scrubbed(['token s3cr3t-value ok\n'])).toBe('token [secret:api-key] ok\n')
    expect(scrubbed(['token s3cr', '3t-va', 'lue and abc\n'])).toBe('token [secret:api-key] and [secret:short]\n')
    expect(scrubbed(['no secrets here'])).toBe('no secrets here')
    expect(scrubbed(['ends with s3cr3t'])).toBe('ends with s3cr3t')
  })

  it('masks a value of other scripts by its bytes and keeps a binary output whole', () => {
    expect(scrubbed(['ключ: пароль-1, ', 'ещё пар', 'оль-1'], new Map([['ru', 'пароль-1']]))).toBe('ключ: [secret:ru], ещё [secret:ru]')
    const binary = Buffer.from([0, 255, 128, 10, 200])
    const scrubber = new Scrubber(values)
    expect(Buffer.concat([scrubber.push(binary), scrubber.end()])).toEqual(binary)
  })

  it('a value inside a longer one leaves the longer one whole', () => {
    expect(scrubbed(['abcdef abc'], new Map([['short', 'abc'], ['long', 'abcdef']]))).toBe('[secret:long] [secret:short]')
  })

  it("its route is one a machine elsewhere carries to the hub, for a POST only", () => {
    expect(hookRouteOf('POST', SECRET_USE_PATH)).toEqual({ path: SECRET_USE_PATH })
    expect(hookRouteOf('GET', SECRET_USE_PATH)).toBeUndefined()
  })
})
