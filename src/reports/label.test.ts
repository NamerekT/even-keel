import { expect, it } from 'vitest'
import { reportLabel } from './label.js'

const zone = 'Europe/Kyiv'
const label = (kind: 'day' | 'week', from: string, to: string, language: 'en' | 'ru' = 'ru') => reportLabel({ kind, from, to, zone }, language)

it('names a day by the date it ends on, one that ends at midnight by the day before', () => {
  expect(label('day', '2026-12-23T06:00:00Z', '2026-12-24T06:00:00Z')).toBe('24 дек.')
  expect(label('day', '2026-12-22T22:00:00Z', '2026-12-23T22:00:00Z')).toBe('23 дек.')
})

it('names a week by its first and last day', () => {
  expect(label('week', '2026-12-14T06:00:00Z', '2026-12-21T06:00:00Z')).toBe('14–20 дек.')
  expect(label('week', '2026-12-28T06:00:00Z', '2027-01-04T06:00:00Z')).toBe('28 дек. – 3 янв.')
})
