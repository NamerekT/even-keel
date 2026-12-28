import { MASK } from './hidden.js'

/** An element of Playwright's `ariaSnapshot({ mode: 'ai' })`. */
export interface AriaNode {
  role: string
  name: string
  ref?: string
  /** `checked`, `disabled`, `expanded`, … as the tree gives them. */
  states: string[]
  /** The cursor over it is a hand: a click means something though its role does not say so. */
  pointer: boolean
  text: string
  url?: string
  children: AriaNode[]
}

/** One line of the short list. */
export interface PageLine {
  /** Tells the same element in two lists. */
  key: string
  text: string
  /** The line with no ref in it and not cut: the same for an element the site drew anew. */
  same: string
}

export interface PageChanges {
  added: PageLine[]
  gone: PageLine[]
  changed: PageLine[]
  /** Lines that read as before under new refs: they are in none of the three. */
  redrawn: number
}

export interface LineOptions {
  urls?: boolean
  whole?: boolean
  /** A line for each option of a dropdown: `all` of them, or only those its own line leaves out. */
  options?: 'all' | 'hidden'
}

const FIELDS = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox', 'slider'])
const LABELLED = new Set([...FIELDS, 'checkbox', 'radio', 'switch'])
const CONTROLS = new Set([...FIELDS, 'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'listbox'])
/** Named so that a session can ask for one part of the page. */
const PLACES = new Set(['dialog', 'alertdialog', 'alert', 'status', 'form', 'table', 'grid', 'navigation', 'main', 'search', 'iframe'])
const QUIET_STATES = /^(active|level=.*|ref=.*|cursor=.*)$/
export const DROPDOWNS = new Set(['combobox', 'listbox'])
const LINE_CHARS = 200
const OPTIONS_SHOWN = 12

const KEY = /^(\S+)(?: ("(?:[^"\\]|\\.)*"|\/.*\/))?((?: \[[^\]]*\])*)$/

/**
 * The tree of a snapshot's YAML. Every text of the page goes through `scrub`; `blind` — the password fields could not
 * be found, so no field shows its value.
 */
export function parseSnapshot(raw: string, scrub: (text: string) => string = (text) => text, blind = false): AriaNode[] {
  const roots: AriaNode[] = []
  const open: Array<{ indent: number; node: AriaNode }> = []
  for (const line of raw.split('\n')) {
    const at = line.indexOf('- ')
    if (at < 0 || line.slice(0, at).trim() !== '') continue
    const [key, value] = keyAndValue(line.slice(at + 2))
    while (open.length > 0 && open.at(-1)!.indent >= at) open.pop()
    const parent = open.at(-1)?.node
    if (key === '/url') {
      if (parent !== undefined) parent.url = scrub(value)
      continue
    }
    if (key.startsWith('/')) continue
    const node = nodeOf(key, value, scrub)
    if (blind && FIELDS.has(node.role) && node.text !== '') node.text = MASK
    ;(parent?.children ?? roots).push(node)
    open.push({ indent: at, node })
  }
  return roots
}

function keyAndValue(line: string): [string, string] {
  if (line.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'(?::\s?(.*))?$/.exec(line)
    if (quoted !== null) return [quoted[1]!.replaceAll("''", "'"), plain(quoted[2] ?? '')]
  }
  const split = /:(?: |$)/.exec(line)
  return split === null ? [line, ''] : [line.slice(0, split.index), plain(line.slice(split.index + split[0].length))]
}

/** A YAML scalar: plain, or in double quotes with JSON's escapes and `\xNN`. */
function plain(value: string): string {
  if (!/^".*"$/.test(value)) return value
  try {
    return JSON.parse(value.replace(/\\(x([0-9a-fA-F]{2})|.)/g, (whole, _escape, hex: string | undefined) => (hex === undefined ? whole : `\\u00${hex}`))) as string
  } catch {
    return value.slice(1, -1)
  }
}

function nodeOf(key: string, value: string, scrub: (text: string) => string): AriaNode {
  const match = KEY.exec(key)
  const flags = [...(match?.[3] ?? '').matchAll(/\[([^\]]*)\]/g)].map((each) => each[1]!)
  const ref = flags.find((each) => each.startsWith('ref='))?.slice(4)
  return {
    role: match?.[1] ?? 'text',
    name: scrub(match?.[2] === undefined ? '' : plain(match[2])),
    ...(ref !== undefined && { ref }),
    states: flags.filter((each) => !QUIET_STATES.test(each)),
    pointer: flags.includes('cursor=pointer'),
    text: scrub(match === null ? `${key}${value === '' ? '' : `: ${value}`}` : value),
    children: [],
  }
}

export function partOf(nodes: AriaNode[], ref: string): AriaNode | undefined {
  for (const node of nodes) {
    const found = node.ref === ref ? node : partOf(node.children, ref)
    if (found !== undefined) return found
  }
  return undefined
}

/** `option` — a line of one option of a dropdown: a row does not take it into its own. */
type Line = PageLine & { option?: true }

/** What can be pressed and read, in the page's order: wrappers go, a table's row is one line, a control's own text is not repeated. */
export function linesOf(nodes: AriaNode[], options: LineOptions = {}): PageLine[] {
  const lines: Line[] = []
  const clip = (text: string, ref: string | undefined) => (options.whole === true || text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS)}… (${text.length} characters${ref === undefined ? '' : `, ${wholeBy(ref)}`})`)
  /** `body` — the line without the ref of its element, which `named` puts before it. */
  const put = (node: AriaNode, body: string, { named = false, same = body } = {}) => {
    const text = named && node.ref !== undefined ? `${node.ref} ${body}` : body
    lines.push({ key: node.ref ?? `text:${text}`, text: clip(text, node.ref), same })
  }
  const walk = (node: AriaNode, said: string): void => {
    const known = (text: string) => text === '' || said.includes(text)
    if (node.role === 'row') {
      const inside: Line[] = linesOf([...(node.text === '' ? [] : [{ ...node, role: 'text', children: [] }]), ...node.children], { ...options, whole: true })
      const cells = inside.filter((line) => line.option !== true)
      if (cells.length > 0) put(node, `row: ${cells.map((line) => line.text).join(' | ')}`, { same: `row: ${cells.map((line) => line.same).join(' | ')}` })
      lines.push(...inside.filter((line) => line.option === true))
      return
    }
    if (CONTROLS.has(node.role) || node.pointer) {
      const name = node.name !== '' || FIELDS.has(node.role) ? node.name : allText(node)
      const body = (ref: string | undefined) => controlText(node, name, ref, options)
      put(node, body(node.ref), { named: true, same: body(undefined) })
      if (!DROPDOWNS.has(node.role)) return node.children.forEach((each) => walk(each, `${said} ${name} ${node.text}`))
      optionLines(node, options.options).forEach((text) => lines.push({ key: `text:${text}`, text, same: text, option: true }))
      return node.children.filter((each) => each.role !== 'option').forEach((each) => walk(each, `${said} ${name}`))
    }
    if (node.role === 'heading' || (node.role === 'img' && node.name !== '')) put(node, `${node.role} ${quoted(node.name || allText(node))}`, { named: true })
    else if (PLACES.has(node.role)) put(node, `${node.role}${node.name === '' ? '' : ` ${quoted(node.name)}`}${node.text === '' ? '' : `: ${node.text}`}`.trim(), { named: true })
    else {
      const own = [node.name, node.text].filter((each) => !known(each)).join(': ')
      if (own !== '') put(node, own)
    }
    unlabelled(node.children).forEach((each) => walk(each, `${said} ${node.name}`))
  }
  unlabelled(nodes).forEach((node) => walk(node, ''))
  return lines
}

/** How a line that is cut is read whole (`Tab.look`). */
const wholeBy = (ref: string) => `tab_look in: ${ref} gives all`

/** The options of a dropdown a line each: `all`, or those past the ones its own line shows. */
function optionLines(node: AriaNode, which: LineOptions['options']): string[] {
  if (which === undefined) return []
  const options = node.children.filter((each) => each.role === 'option').slice(which === 'all' ? 0 : OPTIONS_SHOWN)
  return options.map((each) => `${each.ref === undefined ? '' : `${each.ref} `}option ${quoted(each.name || allText(each))}${each.states.map((state) => ` [${state}]`).join('')}${node.ref === undefined ? '' : ` in ${node.ref}`}`)
}

/** Without the text of a label right beside its field: the field's line has it as the name. */
function unlabelled(nodes: AriaNode[]): AriaNode[] {
  const labels = (node: AriaNode | undefined, text: string) => node !== undefined && LABELLED.has(node.role) && node.name === text
  return nodes.filter((node, index) => {
    const text = node.children.length === 0 && node.name === '' && !node.pointer && (node.role === 'text' || node.role === 'generic') ? node.text : ''
    return text === '' || !(labels(nodes[index - 1], text) || labels(nodes[index + 1], text))
  })
}

/** The line of a control without its ref; `ref` — the one a cut list of options is read by. */
function controlText(node: AriaNode, name: string, ref: string | undefined, { urls, options: apart }: LineOptions): string {
  const role = CONTROLS.has(node.role) ? node.role : 'clickable'
  const states = node.states.map((each) => ` [${each}]`).join('')
  const options = node.children.filter((each) => each.role === 'option')
  const chosen = options.filter((each) => each.states.includes('selected')).map((each) => each.name)
  const value = FIELDS.has(node.role) && node.text !== '' ? node.text : chosen.join(', ')
  return `${role}${name === '' ? '' : ` ${quoted(name)}`}${states}${value === '' ? '' : ` = ${quoted(value)}`}${choiceOf(options, ref, apart)}${urls === true && node.url !== undefined ? ` → ${node.url}` : ''}`
}

function choiceOf(options: AriaNode[], ref: string | undefined, apart: LineOptions['options']): string {
  if (options.length === 0) return ''
  if (apart === 'all') return `, ${options.length} options:`
  const shown = options.slice(0, OPTIONS_SHOWN).map((each) => each.name).join(', ')
  const cut = options.length - OPTIONS_SHOWN
  return ` of ${shown}${cut <= 0 ? '' : ` and ${cut} more${ref === undefined ? '' : ` (${wholeBy(ref)})`}`}`
}

const quoted = (text: string) => JSON.stringify(text)

function allText(node: AriaNode): string {
  return [node.text, ...node.children.map((each) => each.name || allText(each))].filter((each) => each !== '').join(' ')
}

const grouped = (lines: PageLine[], by: 'key' | 'same') => {
  const groups = new Map<string, PageLine[]>()
  for (const line of lines) groups.set(line[by], [...(groups.get(line[by]) ?? []), line])
  return groups
}

export function changesOf(before: PageLine[], after: PageLine[]): PageChanges {
  const left = grouped(before, 'key')
  const came: PageLine[] = []
  const changed: PageLine[] = []
  let redrawn = 0
  for (const line of after) {
    const known = left.get(line.key)?.shift()
    if (known === undefined) came.push(line)
    else if (known.same !== line.same) changed.push(line)
    // The same line with another ref inside: a button of a row drawn anew.
    else if (known.text !== line.text) redrawn++
  }
  // A line that went and one that came reading the same are one element the site drew anew, each pairing once.
  const went = [...left.values()].flat()
  const lost = grouped(went, 'same')
  const paired = new Set<PageLine>()
  const added = came.filter((line) => {
    const old = lost.get(line.same)?.shift()
    if (old === undefined) return true
    paired.add(old)
    if (old.text !== line.text) redrawn++
    return false
  })
  return { added, changed, gone: went.filter((line) => !paired.has(line)), redrawn }
}

/** The lines within `limit` characters, and how many were left out. */
export function listed(lines: PageLine[], limit: number, more = 'ask with find, or for one part with in'): string {
  const shown: string[] = []
  let size = 0
  for (const { text } of lines) {
    size += text.length + 1
    if (size > limit && shown.length > 0) break
    shown.push(text)
  }
  const cut = lines.length - shown.length
  return [...shown, ...(cut === 0 ? [] : [`… ${cut} more lines not shown: ${more}`])].join('\n')
}
