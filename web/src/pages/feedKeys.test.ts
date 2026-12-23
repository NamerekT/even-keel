import { expect, it } from 'vitest'
import { feedKeys } from './feedKeys.js'

const line = (at: string) => ({ at })

it('keeps a line its key when the feed moves on by a line, so only the new one is built', () => {
  const before = feedKeys([line('10:00'), line('10:01'), line('10:02')])
  const after = feedKeys([line('10:01'), line('10:02'), line('10:03')])
  expect(after.slice(0, 2)).toEqual(before.slice(1))
})

it('tells the lines of one moment apart', () => {
  const keys = feedKeys([line('10:00'), line('10:00'), line('')])
  expect(new Set(keys).size).toBe(3)
})
