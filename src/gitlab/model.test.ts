import { describe, expect, it } from 'vitest'
import { issue, linked, note } from './fixture.js'
import { GITLAB_STATUSES, gitlabPriority, gitlabStatus, ProjectMap, toCard, toTrackerTask } from './model.js'

const projects = new ProjectMap({ 'project-id': { key: 'APP', value: 'group/subgroup/app' }, other: { key: 'LIB', value: 'group/lib' } }, 'https://gitlab.example.com')

describe('GitLab issue model', () => {
  it('maps the two native states and scoped or ordinary priority labels', () => {
    expect(GITLAB_STATUSES).toEqual([{ name: 'Opened', category: 'ToDo' }, { name: 'Closed', category: 'Won' }])
    expect(gitlabStatus('closed').category).toBe('Won')
    expect(gitlabPriority(['priority::low', 'PRIORITY: High', 'priority::unknown'])).toBe('high')
    expect(gitlabPriority(['bug'])).toBe('none')
  })

  it('keeps only native inbound blockers, preserving cross-project ids and milestone dates', () => {
    const task = toTrackerTask(issue(), [linked('is_blocked_by', 2), linked('blocks', 3), linked('relates_to', 4), linked('is_blocked_by', 8, 'group/lib')], projects)
    expect(task).toMatchObject({ id: 'APP-1', parent: null, subtasks: 0, blockedBy: ['APP-2', 'LIB-8'], estimate: 0, priority: 'medium', milestone: { label: 'v1.0', targetDate: Date.parse('2026-11-01') } })
    expect(toTrackerTask(issue({ description: 'blocked by #99', milestone: null }), [], projects)).toMatchObject({ blockedBy: [], milestone: null })
  })

  it('dates a closed issue by its closed_at (BTN-1973)', () => {
    const closed_at = '2026-01-02T03:04:05.000+01:00'
    expect(toTrackerTask(issue({ state: 'closed', closed_at }), [], projects).closedAt).toBe('2026-01-02T02:04:05.000Z')
    expect(toTrackerTask(issue({ closed_at }), [], projects)).not.toHaveProperty('closedAt')
  })

  it('dates the last change by updated_at (BTN-2103)', () => {
    expect(toTrackerTask(issue({ updated_at: '2026-01-02T03:04:05.000+01:00' }), [], projects).updatedAt).toBe('2026-01-02T02:04:05.000Z')
    expect(toTrackerTask(issue({}), [], projects)).not.toHaveProperty('updatedAt')
  })

  it('reads the time estimate as hours for the chain and minutes for the card', () => {
    const sized = issue({ time_stats: { time_estimate: 5400 } })
    expect(toTrackerTask(sized, [], projects).estimate).toBe(1.5)
    expect(toCard(sized, [], [], projects).estimate).toBe(90)
    expect(toCard(issue({ time_stats: { time_estimate: 0 } }), [], [], projects).estimate).toBeUndefined()
    expect(toCard(issue(), [], [], projects).estimate).toBeUndefined()
  })

  it('builds a card with directional links and chronological human notes', () => {
    const card = toCard(issue(), [linked('is_blocked_by', 2), linked('blocks', 3), linked('relates_to', 4, 'elsewhere/app')], [note(3), note(1), note(2, { system: true })], projects)
    expect(card).toMatchObject({ id: 'APP-1', description: 'Implement the example.', parent: null, attachments: [] })
    expect(card.blockedBy.map((ref) => ref.id)).toEqual(['APP-2'])
    expect(card.blocks.map((ref) => ref.id)).toEqual(['APP-3'])
    expect(card.related.map((ref) => ref.id)).toEqual(['elsewhere/app#4'])
    expect(card.comments.map((each) => each.text)).toEqual(['Note 1', 'Note 3'])
  })

  it('marks outsiders’ notes and the files only they carry', () => {
    const upload = (name: string) => `![${name}](/uploads/0123456789abcdef0123456789abcdef/${name})`
    const notes = [note(1, { body: upload('shared.png') }), note(2, { body: `${upload('shared.png')} ${upload('theirs.png')}` })]
    const card = toCard(issue(), [], notes, projects, undefined, new Set([2]))
    expect(card.comments.map((each) => each.outsider)).toEqual([undefined, true])
    expect(card.attachments.map((each) => [each.name, each.outsider])).toEqual([['shared.png', undefined], ['theirs.png', true]])
  })

  it('maps projects by GUID and keys without losing subgroups or confusing another host', () => {
    expect(projects.pathOf('project-id')).toBe('group/subgroup/app')
    expect(projects.pathOfKey('APP')).toBe('group/subgroup/app')
    expect(projects.idOf(issue({ web_url: 'https://elsewhere.example.com/group/subgroup/app/-/issues/1' }))).toBe('https://elsewhere.example.com/group/subgroup/app/-/issues/1')
  })
})
