import { EditRefused, type TextPatch } from '../tracker/editor.js'
import { PRIORITIES, type TaskPriority } from '../tracker/model.js'
import type { RunAsk } from './run-change.js'
import { toolSpecs } from './tools.js'

const RUN_TEXTS = ['profile', 'account', 'provider', 'model', 'effort', 'prompt'] as const
const RUN_FIELDS = ['profile', 'account', 'provider', 'model', 'effort', 'window', 'prompt', 'saveAs', 'machines'] as const

/** What an item of a tool's list is called in a refusal; any other list is a text's replacements. */
const NOUNS: Record<string, string> = { tasks: 'task', questions: 'question', newLabels: 'new label' }

interface ArgumentSchema {
  properties?: Record<string, ArgumentSchema>
  items?: ArgumentSchema
}

// The unscoped schema with every capability contains all names known to any session.
const schemas = new Map(toolSpecs(false, undefined, true, true).map((tool) => [tool.name, tool.inputSchema as ArgumentSchema]))

/** Checks names before any tracker, file or retry access, without changing the existing type coercions. */
export function checkToolArgs(name: string, raw: Record<string, unknown>): void {
  const schema = schemas.get(name)
  if (schema === undefined) throw new EditRefused(`there is no tool ${name}`)
  const refused: string[] = []
  const check = (value: unknown, properties: Record<string, ArgumentSchema>, prefix: string, singular: string, plural: string, allowed: string) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const known = Object.keys(properties)
    const unknown = Object.keys(value).filter((key) => !Object.hasOwn(properties, key))
    if (unknown.length > 0) {
      refused.push(`${prefix}${unknown.map((key) => JSON.stringify(key)).join(', ')} ${unknown.length === 1 ? singular : plural}; ${allowed} ${known.join(', ')}`)
    }
  }
  const properties = schema.properties!
  check(raw, properties, '', `is not a parameter of ${name}`, `are not parameters of ${name}`, 'its parameters are')
  for (const [field, spec] of Object.entries(properties)) {
    if (spec.properties !== undefined && field === 'newComponent') check(raw[field], spec.properties, `${field}: `, 'is not its field', 'are not its fields', 'its fields are')
    if (spec.items?.properties === undefined || raw[field] === undefined) continue
    const value = raw[field]
    const items = Array.isArray(value) ? value : [value]
    const noun = NOUNS[field] ?? 'replacement'
    items.forEach((item, index) => check(item, spec.items!.properties!, `${field} #${index + 1}: `, `is not a field of a ${noun}`, `are not fields of a ${noun}`, 'its fields are'))
  }
  if (refused.length > 0) throw new EditRefused(refused.join('\n'))
}

/** A tool's arguments as the agent sent them; each getter refuses a wrong type with a line the agent can act on. */
export class Args {
  constructor(private readonly raw: Record<string, unknown>) {}

  /** The arguments as given, for a tool that checks them itself. */
  all(): Record<string, unknown> {
    return this.raw
  }

  has(name: string): boolean {
    return this.raw[name] !== undefined
  }

  text(name: string): string | undefined {
    const value = this.raw[name]
    if (value === undefined) return undefined
    if (typeof value !== 'string') throw new EditRefused(`"${name}" must be a string`)
    return value
  }

  required(name: string): string {
    const value = this.text(name)
    if (value === undefined || value.trim() === '') throw new EditRefused(`"${name}" is required`)
    return value
  }

  /** A string, `null` to clear, `undefined` when absent. */
  nullable(name: string): string | null | undefined {
    return this.raw[name] === null ? null : this.text(name)
  }

  texts(name: string): string[] {
    const value = this.raw[name]
    if (value === undefined) return []
    if (typeof value === 'string') return [value]
    if (!Array.isArray(value) || value.some((each) => typeof each !== 'string')) throw new EditRefused(`"${name}" must be a list of strings`)
    return value as string[]
  }

  flag(name: string): boolean {
    const value = this.raw[name]
    return value === true || value === 'true'
  }

  integer(name: string): number | undefined {
    const value = this.raw[name]
    if (value === undefined) return undefined
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    if (typeof number !== 'number' || !Number.isSafeInteger(number)) throw new EditRefused(`"${name}" must be an integer`)
    return number
  }

  priority(name: string): TaskPriority | undefined {
    const value = this.text(name)?.trim().toLowerCase()
    if (value === undefined) return undefined
    if (!(PRIORITIES as readonly string[]).includes(value)) throw new EditRefused(`there is no priority "${value}"; the priorities are ${PRIORITIES.join(', ')}`)
    return value as TaskPriority
  }

  /** `{ add, remove }` lists. */
  change(name: string): { add: string[]; remove: string[] } {
    const value = this.raw[name]
    if (value === undefined) return { add: [], remove: [] }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new EditRefused(`"${name}" must be {add, remove}`)
    const inner = new Args(value as Record<string, unknown>)
    return { add: inner.texts('add'), remove: inner.texts('remove') }
  }

  /**
   * The `run` of a task: the parts named, `null` to clear one; `null` — clear the run. The profile, the account and the
   * machines are still the names the call gave (`RunChange` resolves them), `machines: []` clears them too.
   */
  run(name: string): RunAsk | null | undefined {
    const value = this.raw[name]
    if (value === undefined || value === null) return value
    if (typeof value !== 'object' || Array.isArray(value)) throw new EditRefused(`"${name}" must be {${RUN_FIELDS.join(', ')}}`)
    const unknown = Object.keys(value).filter((key) => !(RUN_FIELDS as readonly string[]).includes(key))
    if (unknown.length > 0) throw new EditRefused(`"${name}" takes ${RUN_FIELDS.join(', ')}, not ${unknown.join(', ')}`)
    const inner = new Args(value as Record<string, unknown>)
    const ask: RunAsk = {}
    for (const field of RUN_TEXTS) {
      const given = inner.nullable(field)
      if (given !== undefined) ask[field] = given === null || given.trim() === '' ? null : given
    }
    const { window, machines } = value as { window?: unknown; machines?: unknown }
    if (window !== undefined) ask.window = window === null ? null : inner.integer('window')!
    if (machines !== undefined) ask.machines = machines === null ? null : inner.texts('machines').filter((each) => each.trim() !== '')
    const saveAs = inner.nullable('saveAs')?.trim()
    if (saveAs) ask.saveAs = saveAs
    return ask
  }

  patches(name: string): TextPatch[] {
    const value = this.raw[name]
    if (value === undefined) return []
    const list = Array.isArray(value) ? value : [value]
    return list.map((each, index) => {
      if (typeof each !== 'object' || each === null) throw new EditRefused(`"${name}" item ${index + 1} must be {old, new}`)
      const { old, new: next } = each as { old?: unknown; new?: unknown }
      if (typeof old !== 'string' || typeof next !== 'string') throw new EditRefused(`"${name}" item ${index + 1} must have "old" and "new" strings`)
      return { old, new: next }
    })
  }

  object(name: string): Args {
    const value = this.raw[name]
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new EditRefused(`"${name}" must be an object`)
    return new Args(value as Record<string, unknown>)
  }

  objects(name: string): Args[] {
    const value = this.raw[name]
    if (!Array.isArray(value) || value.length === 0) throw new EditRefused(`"${name}" must be a non-empty list`)
    return value.map((each, index) => {
      if (typeof each !== 'object' || each === null || Array.isArray(each)) throw new EditRefused(`"${name}" item ${index + 1} must be an object`)
      return new Args(each as Record<string, unknown>)
    })
  }
}
