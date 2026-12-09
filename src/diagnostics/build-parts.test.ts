import { describe, expect, it } from 'vitest'
import { slowBuilds } from './build-parts.js'

describe('slowBuilds', () => {
  const clock = () => {
    let ms = 0
    return { now: () => ms, advance: (by: number) => (ms += by) }
  }

  it('logs nothing while a build stays under the threshold', () => {
    const lines: string[] = []
    const time = clock()
    const build = slowBuilds('state', (line) => lines.push(line), { now: time.now, wall: time.now })
    build((part) => part('tasks', () => time.advance(40)))
    expect(lines).toEqual([])
  })

  it('names the slowest parts of a slow build, longest first, with the untimed rest', () => {
    const lines: string[] = []
    const time = clock()
    const build = slowBuilds('state', (line) => lines.push(line), { now: time.now, wall: time.now })
    const result = build((part) => {
      part('tasks', () => time.advance(30))
      part('sessions', () => time.advance(90))
      part('tasks', () => time.advance(20))
      time.advance(10)
      return 'built'
    })
    expect(result).toBe('built')
    expect(lines).toEqual(['state: a build took 150 ms: sessions 90 ms, tasks 50 ms, the rest 10 ms'])
  })

  it('logs once per interval however many slow builds come', () => {
    const lines: string[] = []
    const time = clock()
    const build = slowBuilds('state', (line) => lines.push(line), { now: time.now, wall: time.now, everyMs: 1000 })
    build((part) => part('tasks', () => time.advance(200)))
    build((part) => part('tasks', () => time.advance(200)))
    time.advance(1000)
    build((part) => part('tasks', () => time.advance(200)))
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('state: a build took 200 ms: tasks 200 ms (1 more slow build since the last line, the slowest 200 ms)')
  })

  it('a part that throws still counts and the error goes on', () => {
    const lines: string[] = []
    const time = clock()
    const build = slowBuilds('state', (line) => lines.push(line), { now: time.now, wall: time.now })
    expect(() => build((part) => part('tasks', () => {
      time.advance(150)
      throw new Error('broken')
    }))).toThrow('broken')
    expect(lines).toEqual([])
  })
})
