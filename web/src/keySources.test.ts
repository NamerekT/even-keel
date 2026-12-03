import { describe, expect, it } from 'vitest'
import type { KeyKind } from '../../src/account/model.js'
import type { MachineAccount, MachineSignIn } from '../../src/state.js'
import { keySources, type KeyState } from './keySources.js'

const held = (kind: KeyKind, print: string) => ({ kind, tail: print.slice(-4), print })

const folder = (key: string, kind: KeyKind | null, print: string, patch: Partial<MachineAccount> = {}): MachineAccount => ({
  key, agent: 'claude', email: null, signedIn: true, ...(kind !== null && { heldKey: held(kind, print) }), ...patch,
})

const machine = (id: string, accounts: MachineAccount[], patch: Partial<MachineSignIn> = {}): MachineSignIn => ({
  machine: id, name: `Machine ${id}`, online: true, accounts, login: null, missing: [], ...patch,
})

const state = (hub: NonNullable<KeyState['account']>['accounts'], signIns: MachineSignIn[]): KeyState => ({
  account: { accounts: hub },
  machineSignIns: signIns,
  machineColors: { hub: '#111111', m1: '#222222', m2: '#333333' },
  machineNames: { hub: 'Example server' },
  ownMachine: 'hub',
})

describe('keySources', () => {
  it("offers the hub's keys first, then each other machine's, by name else folder, the target and the hub's own machine left out", () => {
    const given = state(
      [{ key: 'team', name: 'Team key', heldKey: held('anthropic', 'aaaa0001') }, { key: 'plain', heldKey: held('anthropic', 'aaaa0002') }],
      [machine('hub', [folder('x', 'anthropic', 'zzzz9999')]), machine('m1', [folder('own', 'anthropic', 'bbbb0001')]), machine('m2', [folder('spare', 'anthropic', 'cccc0001', { name: 'Spare' })], { online: false })],
    )
    expect(keySources(given, 'm1', 'claude')).toEqual([
      { place: 'hub', name: 'Example server', color: '#111111', online: true, keys: [{ from: 'team', name: 'Team key', kind: 'anthropic', tail: '0001' }, { from: 'plain', name: 'plain', kind: 'anthropic', tail: '0002' }] },
      { place: 'm2', name: 'Machine m2', color: '#333333', online: false, keys: [{ from: 'spare', name: 'Spare', kind: 'anthropic', tail: '0001' }] },
    ])
  })

  it('offers no key the target holds, none twice, and leaves out a place with none left', () => {
    const given = state(
      [{ key: 'team', heldKey: held('anthropic', 'aaaa0001') }, { key: 'other', heldKey: held('anthropic', 'aaaa0002') }],
      [machine('m1', [folder('copy', 'anthropic', 'aaaa0001')]), machine('m2', [folder('copy2', 'anthropic', 'aaaa0002')])],
    )
    expect(keySources(given, 'm1', 'claude').map((each) => [each.place, each.keys.map((key) => key.from)])).toEqual([['hub', ['other']]])
  })

  it('offers a key with no print yet and never takes it for another', () => {
    const given = state(
      [{ key: 'team', heldKey: { kind: 'anthropic', tail: '0001' } }],
      [machine('m1', [folder('copy', null, ''), { key: 'bare', agent: 'claude', email: null, signedIn: true, heldKey: { kind: 'anthropic', tail: '0001' } }]), machine('m2', [folder('spare', 'anthropic', 'cccc0001')])],
    )
    expect(keySources(given, 'm1', 'claude').map((each) => [each.place, each.keys.map((key) => key.from)])).toEqual([['hub', ['team']], ['m2', ['spare']]])
  })

  it("takes each window's kinds: Codex OpenAI, OpenCode three providers, OpenCode Go its own, Copilot GitHub's", () => {
    const given = state([
      { key: 'a', heldKey: held('anthropic', 'p1') }, { key: 'o', heldKey: held('openai', 'p2') }, { key: 'r', heldKey: held('openrouter', 'p3') },
      { key: 'g', heldKey: held('opencode-go', 'p4') }, { key: 'z', heldKey: held('opencode', 'p5') }, { key: 'h', heldKey: held('github', 'p6') }, { key: 'sub' },
    ], [])
    const froms = (agent: string, provider?: string) => keySources(given, 'm1', agent, provider).flatMap((each) => each.keys.map((key) => key.from))
    expect(froms('claude')).toEqual(['a'])
    expect(froms('codex')).toEqual(['o'])
    expect(froms('opencode')).toEqual(['a', 'o', 'r'])
    expect(froms('opencode', 'opencode-go')).toEqual(['g'])
    expect(froms('copilot')).toEqual(['h'])
  })
})
