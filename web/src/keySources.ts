import type { KeyKind } from '../../src/account/model.js'
import type { EvenKeelState } from '../../src/state.js'

/** A key a key window may take from another place (EKR-155): the folder it is in, never the key. */
export interface KeySource {
  /** The folder whose key it is. */
  from: string
  /** The account's name there, else its folder's: what the copy is named by. */
  name: string
  kind: KeyKind
  tail: string
}

/** One place keys come from: the hub, or a machine elsewhere by its id. */
export interface KeyPlace {
  place: 'hub' | string
  name: string
  color: string | null
  online: boolean
  keys: KeySource[]
}

/** The kinds of key a key window of the agent takes; OpenCode Go's window takes only its own. */
export function keyKindsFor(agent: string, provider?: string): readonly KeyKind[] {
  if (agent === 'claude') return ['anthropic']
  if (agent === 'codex') return ['openai']
  if (agent === 'copilot') return ['github']
  if (agent === 'opencode') return provider === 'opencode-go' ? ['opencode-go'] : ['anthropic', 'openai', 'openrouter']
  return []
}

/** What of the page's state the sources come from. */
export type KeyState = Pick<EvenKeelState, 'machineSignIns' | 'machineColors' | 'machineNames' | 'ownMachine'> & { account?: { accounts: readonly Holder[] } }

interface Holder {
  key: string
  name?: string | null
  heldKey?: { kind: KeyKind; tail: string; print?: string }
}

/**
 * The keys a key window for `target` may take, by place (EKR-155, `docs/machines/machine-side.md`, "A key from another
 * place"): the hub first, then each machine elsewhere. A key the target already holds is not offered, nor one an
 * earlier place showed; a place left with no key is left out. A key with no print yet (no salt known) is offered and
 * never taken for another.
 */
export function keySources(state: KeyState, target: string, agent: string, provider?: string): KeyPlace[] {
  const kinds = keyKindsFor(agent, provider)
  const signIns = state.machineSignIns ?? []
  const seen = new Set<string>()
  for (const each of signIns.find((one) => one.machine === target)?.accounts ?? []) {
    if (each.heldKey?.print !== undefined) seen.add(each.heldKey.print)
  }
  const keysOf = (holders: readonly Holder[]): KeySource[] => holders.flatMap((each) => {
    const held = each.heldKey
    if (held === undefined || !kinds.includes(held.kind)) return []
    if (held.print !== undefined && seen.has(held.print)) return []
    if (held.print !== undefined) seen.add(held.print)
    return [{ from: each.key, name: each.name ?? each.key, kind: held.kind, tail: held.tail }]
  })
  const own = state.ownMachine
  const colorOf = (machine: string | undefined) => (machine === undefined ? null : state.machineColors?.[machine] ?? null)
  const places: KeyPlace[] = [{
    place: 'hub',
    name: own === undefined ? '' : state.machineNames?.[own] ?? '',
    color: colorOf(own),
    online: true,
    keys: keysOf(state.account?.accounts ?? []),
  }]
  for (const machine of signIns) {
    if (machine.machine === target || machine.machine === own) continue
    places.push({ place: machine.machine, name: machine.name, color: colorOf(machine.machine), online: machine.online, keys: keysOf(machine.accounts) })
  }
  return places.filter((each) => each.keys.length > 0)
}
