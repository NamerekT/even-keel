import { describe, expect, it } from 'vitest'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { COPILOT } from '../copilot/name.js'
import { OPENCODE } from '../opencode/name.js'
import { heldKeyOf, keyPrint, newKeySalt } from './key-print.js'

const KEY = 'sk-ant-api03-0000fake0example'
const ANTHROPIC = 'sk-ant-api03-FAKE0000000000000000000000000000-example'

describe("a key's fingerprint (EKR-159)", () => {
  it('is the same for one key on one salt, whatever blank space the folder kept around it, and holds no part of the key', () => {
    const salt = newKeySalt()
    expect(keyPrint(salt, `${KEY}\n`)).toBe(keyPrint(salt, KEY))
    expect(keyPrint(salt, KEY)).not.toContain('example')
  })

  it('differs for another key and on another salt', () => {
    const salt = newKeySalt()
    expect(keyPrint(salt, `${KEY}2`)).not.toBe(keyPrint(salt, KEY))
    expect(keyPrint(newKeySalt(), KEY)).not.toBe(keyPrint(salt, KEY))
  })
})

describe('heldKeyOf (EKR-155)', () => {
  it('names the kind by the agent and, for OpenCode, by the key or its console provider', () => {
    expect(heldKeyOf(CLAUDE, ANTHROPIC, null, undefined).kind).toBe('anthropic')
    expect(heldKeyOf(CODEX, 'sk-proj-xxxxxxxx77c2', null, undefined).kind).toBe('openai')
    expect(heldKeyOf(COPILOT, 'github_pat_xxxxxxxx4k2q', null, undefined).kind).toBe('github')
    expect(heldKeyOf(OPENCODE, 'sk-or-v1-xxxxxxxxa1f3', null, undefined).kind).toBe('openrouter')
    expect(heldKeyOf(OPENCODE, ANTHROPIC, null, undefined).kind).toBe('anthropic')
    expect(heldKeyOf(OPENCODE, 'sk-xxxxxxxxgo01', 'opencode-go', undefined).kind).toBe('opencode-go')
  })

  it("keeps the last four characters as the tail, and the print only on the hub's salt", () => {
    const salt = newKeySalt()
    expect(heldKeyOf(CLAUDE, `${ANTHROPIC}\n`, null, salt)).toEqual({ kind: 'anthropic', tail: 'mple', print: keyPrint(salt, ANTHROPIC) })
    expect(heldKeyOf(CLAUDE, ANTHROPIC, null, undefined)).toEqual({ kind: 'anthropic', tail: 'mple' })
  })
})
