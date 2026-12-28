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

describe('an encoded value is masked too (BTN-2686)', () => {
  // Fake, with every character an encoder treats in its own way.
  const password = 'Pa>>?~/w+d "q"\\z'
  const over = new Map([['pw', password]])
  const masked = (text: string) => scrubbed([text], over)
  const base64 = (text: string) => Buffer.from(text).toString('base64')
  const base64url = (text: string) => Buffer.from(text).toString('base64url')
  const percent = encodeURIComponent(password)

  it.each(['l:', 'lo:', 'log:', ''])('masks the whole base64 run that holds it, behind "%s"', (login) => {
    for (const after of ['', ':x', '=tail']) {
      expect(masked(`Basic ${base64(login + password + after)}\n`)).toBe('Basic [secret:pw]\n')
      expect(masked(`t ${base64url(login + password + after)}.sig\n`)).toBe('t [secret:pw].sig\n')
    }
  })

  it('masks base64 that is percent-encoded or has its slashes escaped', () => {
    const whole = base64(`log:${password}`)
    expect(masked(`?a=${encodeURIComponent(whole)}&b=1`)).toBe('?a=[secret:pw]&b=1')
    expect(masked(`{"a":"${whole.replaceAll('/', '\\/')}"}`)).toBe('{"a":"[secret:pw]"}')
  })

  it('masks it percent-encoded, in either case of the digits, a space as %20 or +', () => {
    const lower = percent.replace(/%[0-9A-F]{2}/g, (byte) => byte.toLowerCase())
    const form = new URLSearchParams({ v: password }).toString().slice(2)
    // As Python's quote writes it: the slash stays.
    const partly = percent.replaceAll('%2F', '/')
    for (const written of [percent, lower, percent.replaceAll('%20', '+'), form, partly]) {
      expect(masked(`GET /?k=${written}&x=1`)).toBe('GET /?k=[secret:pw]&x=1')
    }
  })

  it('masks it as a JSON string writes it', () => {
    const escaped = JSON.stringify(password)
    expect(masked(`{"k":${escaped}}`)).toBe('{"k":"[secret:pw]"}')
    expect(masked(`{"k":${escaped.replaceAll('/', '\\/').replaceAll('>', '\\u003E')}}`)).toBe('{"k":"[secret:pw]"}')
    const other = new Map([['ru', 'пароль\t1\u0001😀']])
    const ascii = '\\u043f\\u0430\\u0440\\u043E\\u043b\\u044c\\t1\\u0001\\ud83d\\ude00'
    expect(scrubbed([`{"k":"${ascii}"}`], other)).toBe('{"k":"[secret:ru]"}')
    expect(scrubbed([`{"k":${JSON.stringify(other.get('ru'))}}`], other)).toBe('{"k":"[secret:ru]"}')
  })

  it.each([
    ['Basic', `Basic ${base64(`log:${password}`)}\r\n> `],
    ['percent', `?k=${percent}&`],
    ['JSON', `{"k":${JSON.stringify(password)}}`],
    ['plain', `k ${password} `],
  ])('finds the %s form wherever a chunk cuts it', (_, output) => {
    const whole = masked(output)
    expect(whole).toContain('[secret:pw]')
    for (let at = 1; at < output.length; at++) expect(scrubbed([output.slice(0, at), output.slice(at)], over)).toBe(whole)
    expect(scrubbed([...output], over)).toBe(whole)
  })

  it('lets a finished line go at once', () => {
    const scrubber = new Scrubber(over)
    expect(scrubber.push(Buffer.from('listening on port 80\n')).toString()).toBe('listening on port 80\n')
  })

  it('leaves the base64 of a short value and of other text as it came', () => {
    const output = `${base64('log:abc')} ${base64('abcde')} ${base64('nothing of the kind here')}\n`
    expect(scrubbed([output], new Map([['short', 'abc'], ['five', 'abcde'], ['pw', password]]))).toBe(output)
    expect(scrubbed([base64('log:abcdef')], new Map([['six', 'abcdef']]))).toBe('[secret:six]')
  })

  it('masks it inside a base64 run too long to hold, and the rest of that run', () => {
    const run = base64(`${'a'.repeat(150_000)}${password}${'b'.repeat(150_000)}`)
    const chunks = [`see ${run.slice(0, 100)}`, ...run.slice(100).match(/.{1,7000}/g)!, ' done\n']
    const out = scrubbed(chunks, over)
    expect(out).toContain('[secret:pw] done\n')
    expect(out).not.toContain(base64(password).slice(4, 16))
    expect(out.length).toBeLessThan(250_000)
  })

  it('keeps back the characters of a long run that hold bits of the value, when a chunk ends inside it', () => {
    // One byte past a group of three: the two characters before the found part hold the value's first byte.
    const run = base64(`${'a'.repeat(150_001)}${password}`)
    const out = scrubbed([run.slice(0, 200_010), run.slice(200_010)], over)
    expect(out).toMatch(/\[secret:pw\]$/)
    expect(out.indexOf('[secret:pw]')).toBeLessThanOrEqual(200_000)
  })
})
