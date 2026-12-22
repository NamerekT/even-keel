import { describe, expect, it } from 'vitest'
import { DEFAULT_RISKY, isRisky, isSending } from './risky.js'

describe('isRisky', () => {
  it.each(['Отправить', 'Оплатить 100 ₽', 'Удалить аккаунт', 'Опубликовать', 'Подписать', 'Send', 'Pay now', 'DELETE', 'Publish post', 'Sign', 'Sign document', 'Place order', 'Absenden', 'Jetzt kaufen', 'Löschen', 'Zahlungspflichtig bestellen', 'Submit\n  form'])('%s', (label) =>
    expect(isRisky(label, DEFAULT_RISKY)).toBe(true))
  it.each(['', 'Войти', 'Sign in', 'Sign up', 'Search', 'Next', 'Поиск', 'Weiter', 'Payload', 'Postcode', 'Assign', 'Compose', `How to delete ${'a very long story '.repeat(6)}`])('not %s', (label) => expect(isRisky(label, DEFAULT_RISKY)).toBe(false))
  it('goes by the list it is given', () => {
    expect(isRisky('Send', ['launch'])).toBe(false)
    expect(isRisky('Launch it', ['launch'])).toBe(true)
    expect(isRisky('a (b', ['(b'])).toBe(true)
    expect(isRisky('Send', [' ', '*'])).toBe(false)
  })
})

describe('isSending', () => {
  it.each([
    ['GET', undefined, false],
    ['HEAD', undefined, false],
    ['POST', undefined, true],
    ['POST', 'a=1', true],
    ['DELETE', undefined, true],
    ['POST', '{"query":"query { me { id } }"}', false],
    ['POST', '[{"query":"{ me }"},{"query":"mutation { drop }"}]', true],
    ['POST', '{"query":"fragment F on U { id } mutation X { drop }"}', true],
    ['POST', '{"query":"shoes"}', true],
    ['POST', '[]', true],
    ['POST', 'null', true],
  ])('%s %s', (method, body, sends) => expect(isSending(method, body)).toBe(sends))
})
