import { describe, expect, it } from 'vitest'
import { projectPulses } from './pulse.js'

const chat = (project: string, state: 'waiting' | 'answered' | 'cold', unread: boolean, lastAt: string) => ({ project, state, unread, lastAt })

describe('projectPulses', () => {
  it('counts a project’s waiting and unread chats and dates its last one to the minute', () => {
    const chats = [chat('ABC', 'waiting', true, '2026-12-20T10:00:10.000Z'), chat('ABC', 'answered', true, '2026-12-20T11:05:42.100Z'), chat('ABC', 'cold', false, '2026-12-19T09:00:00.000Z')]
    expect(projectPulses(['ABC'], chats, () => null, [])).toEqual({ ABC: { waiting: 1, unread: 2, chatAt: '2026-12-20T11:05:00.000Z', movedAt: '2026-12-20T11:05:00.000Z' } })
  })

  it('takes the last chat from the archive once none is active', () => {
    expect(projectPulses(['ABC'], [], () => '2026-12-01T08:00:30.000Z', [])).toEqual({ ABC: { waiting: 0, unread: 0, chatAt: '2026-12-01T08:00:00.000Z', movedAt: '2026-12-01T08:00:00.000Z' } })
  })

  it('moves by the latest of a launch and a chat', () => {
    const launches = [{ project: 'ABC', at: '2026-12-21T10:00:00.000Z' }, { project: 'XYZ', at: '2026-12-22T10:00:00.000Z' }]
    const pulses = projectPulses(['ABC', 'XYZ'], [chat('ABC', 'cold', false, '2026-12-20T10:00:00.000Z')], () => null, launches)
    expect(pulses.ABC).toMatchObject({ chatAt: '2026-12-20T10:00:00.000Z', movedAt: '2026-12-21T10:00:00.000Z' })
    expect(pulses.XYZ).toEqual({ waiting: 0, unread: 0, movedAt: '2026-12-22T10:00:00.000Z' })
  })

  it('leaves out a project nothing ever moved in', () => {
    expect(projectPulses(['ABC'], [], () => null, [])).toEqual({})
  })
})
