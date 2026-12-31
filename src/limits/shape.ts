const MAX_LENGTH = 4000
const MAX_DEPTH = 8
/** A key of an answer is printed only when it reads as a field name: a map may be keyed by a login, an id or a token. */
const FIELD_NAME = /^[A-Za-z_]\w{0,38}$/

/** The structure of a JSON answer for the log: field names and types, never a value. */
export function answerShape(body: unknown): string {
  if (body === undefined) return 'not JSON'
  const shape = shapeOf(body, 0)
  return shape.length <= MAX_LENGTH ? shape : `${shape.slice(0, MAX_LENGTH - 1)}…`
}

function shapeOf(value: unknown, depth: number): string {
  if (value === null) return 'null'
  if (typeof value !== 'object') return typeof value
  if (depth === MAX_DEPTH) return '…'
  if (Array.isArray(value)) return `[${[...new Set(value.map((item) => shapeOf(item, depth + 1)))].join(' | ')}]`
  const fields = Object.entries(value).map(([key, field]) => `${FIELD_NAME.test(key) ? key : '?'}: ${shapeOf(field, depth + 1)}`)
  return `{${[...new Set(fields)].join(', ')}}`
}
