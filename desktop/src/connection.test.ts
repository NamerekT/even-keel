import { describe, expect, it } from 'vitest'
import { connectionLost } from './connection.js'

/** `answers` — of the registry, one a look; after the last one the command has ended. */
async function lost(answers: boolean[]): Promise<{ lost: boolean; looks: number }> {
  const done = new AbortController()
  let looks = 0
  const online = async () => {
    const answer = answers[looks]!
    looks += 1
    if (looks === answers.length) done.abort()
    return answer
  }
  return { lost: await connectionLost({ online, sleep: async () => {} }, done.signal), looks }
}

const away = (times: number): boolean[] => Array.from({ length: times }, () => false)

describe('connectionLost', () => {
  it('is lost after a minute with no answer', async () => {
    expect(await lost([true, ...away(20)])).toEqual({ lost: true, looks: 7 })
  })

  it('is not lost by a short break', async () => {
    expect((await lost([true, ...away(5), true, ...away(5), true])).lost).toBe(false)
  })

  it('says nothing where the registry never answered: npm may have a mirror or a proxy of its own', async () => {
    expect((await lost(away(30))).lost).toBe(false)
  })
})
