import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { settleOsPassword } from './local-state.js'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'even-keel-state-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = () => JSON.parse(readFileSync(join(dir, 'Local State'), 'utf8')) as { os_crypt?: unknown; password_manager: Record<string, unknown> }

it('says of a new profile that its system password was tried already', () => {
  settleOsPassword(dir)
  expect(read().password_manager).toEqual({ os_password_blank: false, os_password_last_changed: '9000000000000000000' })
})

it('keeps what the browser wrote, the key of its cookies first of all', () => {
  writeFileSync(join(dir, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: 'abc' }, password_manager: { is_biometric_avaliable: true } }))
  settleOsPassword(dir)
  expect(read()).toMatchObject({ os_crypt: { encrypted_key: 'abc' }, password_manager: { is_biometric_avaliable: true, os_password_last_changed: '9000000000000000000' } })
})

it('writes over the time the browser put there: the password may have changed since', () => {
  writeFileSync(join(dir, 'Local State'), JSON.stringify({ password_manager: { os_password_blank: false, os_password_last_changed: '13370000000000000' } }))
  settleOsPassword(dir)
  expect(read().password_manager.os_password_last_changed).toBe('9000000000000000000')
})

it('does not rewrite a profile that is settled already', () => {
  const settled = `{ "password_manager": { "os_password_last_changed": "9000000000000000000" } }`
  writeFileSync(join(dir, 'Local State'), settled)
  settleOsPassword(dir)
  expect(readFileSync(join(dir, 'Local State'), 'utf8')).toBe(settled)
})

it('starts a broken file anew', () => {
  writeFileSync(join(dir, 'Local State'), '{"os_cry')
  settleOsPassword(dir)
  expect(read().password_manager.os_password_blank).toBe(false)
})
