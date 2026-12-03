import { describe, expect, it } from 'vitest'
import { keyPrint, newKeySalt } from './key-print.js'

const KEY = 'sk-ant-api03-0000fake0example'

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
