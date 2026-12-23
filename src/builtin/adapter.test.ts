import { afterEach, expect, it } from 'vitest'
import type { Db } from '../storage/database.js'
import { attachBuiltin, builtin } from './adapter.js'

const db = {} as Db
const silentSince = () => builtin.setup({}, [])!.silentSince!()

afterEach(() => attachBuiltin(undefined))

it('is silent only since its database lost the connection', () => {
  let lost: string | null = null
  attachBuiltin(db, undefined, { view: () => ({ lostAt: lost }) })
  expect(silentSince()).toBeNull()
  lost = '2026-12-22T10:00:00.000Z'
  expect(silentSince()).toBe(Date.UTC(2026, 11, 22, 10))
})

it('is never silent on a database without a connection to lose', () => {
  attachBuiltin(db, undefined, undefined)
  expect(silentSince()).toBeNull()
})
