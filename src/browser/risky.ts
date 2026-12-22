/**
 * The words on a button of a foreign site that wait for a person's yes (BTN-2209): sending, paying, deleting, publishing,
 * signing, in Russian, English and German. A word at the end of which stands `*` is a beginning: `удал*`.
 */
export const DEFAULT_RISKY: readonly string[] = [
  'отправ*', 'послать', 'оплат*', 'заплат*', 'купить', 'заказать', 'оформить', 'пожертвовать', 'перевести деньги', 'списать', 'удал*', 'стереть', 'опублик*', 'разместить', 'подпис*', 'подтверд*', 'забронировать',
  'send', 'submit', 'pay', 'buy', 'order', 'purchase', 'checkout', 'check out', 'donate', 'transfer', 'withdraw', 'delete', 'remove', 'erase', 'publish', 'post', 'tweet', 'sign', 'subscribe', 'confirm', 'book now', 'place bid',
  'senden', 'absenden', 'abschicken', 'versenden', 'zahlen', 'bezahl*', 'zahlungspflichtig*', 'kaufen', 'bestell*', 'spenden', 'überweis*', 'lösch*', 'entfern*', 'veröffentlich*', 'posten', 'unterschreib*', 'unterzeichn*', 'signieren', 'abonnieren', 'bestätig*', 'buchen',
]

/** Longer than any button: the text of a card or an article that is a link as a whole. */
const LABEL_CHARS = 80
/** An entrance, not a signature. */
const ENTRANCE = /(?<![\p{L}\p{N}])sign[\s-]?(?:in|up|out|on|off)(?![\p{L}\p{N}])/giu

export function isRisky(label: string, words: readonly string[]): boolean {
  const text = label.replace(/\s+/g, ' ').trim().replace(ENTRANCE, ' ')
  if (text === '' || text.length > LABEL_CHARS) return false
  return words.some((each) => {
    const start = each.endsWith('*')
    const word = (start ? each.slice(0, -1) : each).trim()
    if (word === '') return false
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}${start ? '' : '(?![\\p{L}\\p{N}])'}`, 'iu').test(text)
  })
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether a request changes something on its server; a GraphQL query is sent as a POST and only reads. */
export function isSending(method: string, body: string | undefined): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false
  if (body === undefined) return true
  try {
    const sent = JSON.parse(body) as unknown
    const operations = Array.isArray(sent) ? sent : [sent]
    return operations.length === 0 || !operations.every((each) => {
      const query = (each as { query?: unknown } | null)?.query
      return typeof query === 'string' && /^\s*(?:query\b|\{|fragment\b|#)/.test(query) && !/\bmutation\b/.test(query)
    })
  } catch {
    return true
  }
}
