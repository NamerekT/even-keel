import { sameName } from '../chain/rules.js'
import { sameChoice } from '../machine/choice.js'
import { EditRefused, type TaskEditor } from '../tracker/editor.js'
import { MEANING_LIMIT } from '../tracker/labels.js'
import type { Args } from './args.js'
import { entryText, pinnedPatch, type PoolMachine } from './run-machines.js'
import type { TrackerTerms } from './vocabulary.js'

// The components of a tracker as an agent reads them, each with the first line of its description, and the new one a call
// may bring (BTN-2514).

/** A component a session makes, or one without a description it fills: `newComponent` of `tasks_create` and `task_update`. */
export interface NewComponent {
  name: string
  description: string
  /** As the agent named them; absent — none named. */
  machines?: string[]
}

/** What `componentToMake` found to be written. */
export interface ComponentPlan {
  /** The tracker's spelling of an existing component, or the new name. */
  name: string
  description: string
  machines: string[]
  /** The component exists without a description, which the call writes. */
  fill: boolean
}

const LISTED = 40

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** A name as its words alone: "Server (Linux)" and "linux-server" are the component "Server Linux" (BTN-2608). */
const wordsOf = (name: string) => (name.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? []).sort().join(' ')

/** The first line of a Markdown description as plain text, cut to the limit of a meaning. */
function firstLine(description: string): string {
  const line = oneLine((description.split('\n').find((each) => each.trim() !== '') ?? '').replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, ''))
  return [...line].length > MEANING_LIMIT ? `${[...line].slice(0, MEANING_LIMIT - 1).join('')}…` : line
}

const factsOf = (terms: TrackerTerms, name: string) =>
  Object.entries(terms.known?.componentFacts ?? {}).find(([each]) => sameName(each, name))?.[1]

/** `  Name — first line (machines: …)` a component, the ones past 40 counted. */
export function componentRows(terms: TrackerTerms): string[] {
  const list = terms.components ?? []
  const rows = list.slice(0, LISTED).map((name) => {
    const facts = factsOf(terms, name)
    const line = firstLine(facts?.description ?? '')
    const machines = facts?.machines ?? []
    const places = machines.length === 0 ? '' : ` (machines: ${machines.map((each) => entryText(each, terms.pool)).join(', ')})`
    return `  ${name}${line === '' ? '' : ` — ${line}`}${places}`
  })
  return list.length > LISTED ? [...rows, `  ${list.length - LISTED} more`] : rows
}

export function newComponentArg(args: Args): NewComponent | null {
  if (!args.has('newComponent')) return null
  const given = args.object('newComponent')
  const machines = given.has('machines') ? given.texts('machines').filter((each) => each.trim() !== '') : undefined
  return { name: oneLine(given.required('name')), description: (given.text('description') ?? '').trim(), ...(machines === undefined ? {} : { machines }) }
}

/** The machines of the component a task takes, the one the call makes among them; empty — it names none. */
export function componentMachinesOf(terms: TrackerTerms, name: string | null | undefined, made: ComponentPlan | null): readonly string[] {
  if (name == null) return []
  if (made !== null && sameName(made.name, name)) return made.machines
  return factsOf(terms, name)?.machines ?? []
}

/**
 * What a call's `newComponent` writes, `null` — nothing, since the tracker has it as named. Refused: a name much like an
 * existing one, where the user did not allow it, a new one without a description, one no task of the call takes (`used`),
 * and any change of a written description or of the machines of an existing one.
 */
export function componentToMake(offered: NewComponent | null, used: readonly string[], terms: TrackerTerms, pool: readonly PoolMachine[]): ComponentPlan | null {
  if (offered === null) return null
  const existing = (terms.components ?? []).find((each) => sameName(each, offered.name))
  const words = wordsOf(offered.name)
  const alike = existing === undefined && words !== '' ? (terms.components ?? []).find((each) => wordsOf(each) === words) : undefined
  if (alike !== undefined) throw new EditRefused(`the project has the component "${alike}" already: name it in "component" instead of "${offered.name}"`)
  const name = existing ?? offered.name
  if (!terms.newComponents) throw new EditRefused(`the component "${name}" was not made: only the user makes a new one here`)
  if (!used.some((each) => sameName(each, name))) throw new EditRefused(`the new component "${name}" is on no task of this call: name it in "component" too`)
  const machines = offered.machines === undefined ? undefined : (pinnedPatch({ machines: offered.machines }, pool).machines ?? [])
  if (existing === undefined) {
    if (offered.description === '') throw new EditRefused(`the new component "${name}" needs a "description": one line, what belongs here`)
    return { name, description: offered.description, machines: machines ?? [], fill: false }
  }
  const facts = factsOf(terms, existing)
  if (machines !== undefined && !sameChoice(machines, facts?.machines ?? [])) throw new EditRefused(`the machines of the component "${name}" are the user's: send "newComponent" without "machines"`)
  const written = facts?.description ?? ''
  if (offered.description === '' || offered.description === written.trim()) return null
  if (written.trim() !== '') throw new EditRefused(`the component "${name}" has a description already; only the user changes it`)
  return { name, description: offered.description, machines: facts?.machines ?? [], fill: true }
}

export async function makeComponent(editor: TaskEditor, project: string, plan: ComponentPlan | null): Promise<void> {
  if (plan !== null) await editor.saveSessionComponent!(project, { name: plan.name, description: plan.description, machines: plan.machines })
}

export const componentMadeIn = (plan: ComponentPlan) => `component "${plan.name}" ${plan.fill ? 'got its description' : 'made'}`

/** The refusal of an unknown component: the ones there are and, where allowed, the call repeated with `newComponent`. */
export function unknownComponent(name: string, terms: TrackerTerms): EditRefused {
  const rows = componentRows(terms)
  const listed = rows.length === 0 ? ' The project has none.' : ` The components are:\n${rows.join('\n')}`
  if (!terms.newComponents) {
    const next = rows.length === 0 ? 'Send the task without one' : 'Pick one of them, or send the task without one'
    return new EditRefused(`there is no component "${name}", only the user makes one here.${listed}\n${next}`)
  }
  const when = rows.length === 0 ? 'If more' : 'Pick one. None fits and more'
  return new EditRefused(
    `there is no component "${name}".${listed}\n${when} tasks will come to this part of the project — repeat the call with\nnewComponent: {"name": ${JSON.stringify(name)}, "description": "<one line: what belongs here>"} beside the same component`,
  )
}
