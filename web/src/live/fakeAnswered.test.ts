import { expect, it } from 'vitest'
import { quietTasks } from '../completion.js'
import { offersAccept } from '../pages/acceptAnswer.js'
import { createFakeSource } from './fake.js'

it('?chain=answered: the turn is checked and merged nothing, so "Accept as answer" is offered (BTN-2323)', () => {
  const { state } = createFakeSource('?chain=answered').snapshot()
  const session = state?.sessions.find((each) => each.task === 'ABC-5')
  expect(session).toBeDefined()
  expect(offersAccept(session!, 'ABC-5', state?.works.ABC?.['ABC-5'], quietTasks(state).has('ABC-5'))).toBe(true)
})
