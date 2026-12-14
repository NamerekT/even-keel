import { expect, it } from 'vitest'
import { Steps } from './steps.js'

it('names each step with its time, a failed one too', async () => {
  let now = 0
  const steps = new Steps(() => now)
  expect(await steps.time('the read', async () => ((now += 12.4), 'text'))).toBe('text')
  await expect(steps.time('the kill', async () => { now += 3; throw new Error('refused') })).rejects.toThrow('refused')
  expect(String(steps)).toBe('the read 12 ms, the kill 3 ms')
})
