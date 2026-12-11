import { describe, expect, it } from 'vitest'
import { issue } from './fixture.js'
import { backlogState, linearPlace, linearPriority, linearStatus, readyState, toCard, toTrackerTask, type LinearCardIssue, type LinearRef, type TeamStateDoc } from './model.js'

describe('linear place', () => {
  it('takes the key for the team, the value for a project of it', () => {
    expect(linearPlace('ENG', undefined)).toEqual({ team: 'ENG', project: null })
    expect(linearPlace('ENG', ' Web app ')).toEqual({ team: 'ENG', project: 'Web app' })
  })

  it('takes the team from a value that names it, so the key is free: TEAM/Project or TEAM/ for the whole team', () => {
    expect(linearPlace('GS', 'NAM/GameStore')).toEqual({ team: 'NAM', project: 'GameStore' })
    expect(linearPlace('GS', 'NAM/')).toEqual({ team: 'NAM', project: null })
    expect(linearPlace('GS', 'NAM/Web / mobile')).toEqual({ team: 'NAM', project: 'Web / mobile' })
  })

  it('keeps a slash of a project name that does not start with a team key', () => {
    expect(linearPlace('ENG', 'Web / mobile')).toEqual({ team: 'ENG', project: 'Web / mobile' })
  })
})

describe('linear status', () => {
  it('takes the category from the type of the workflow state and keeps its name', () => {
    expect(linearStatus({ name: 'Triage', type: 'triage' })).toEqual({ name: 'Triage', category: 'UnStarted' })
    expect(linearStatus({ name: 'Backlog', type: 'backlog' })).toEqual({ name: 'Backlog', category: 'UnStarted' })
    expect(linearStatus({ name: 'Todo', type: 'unstarted' })).toEqual({ name: 'Todo', category: 'ToDo' })
    expect(linearStatus({ name: 'In Review', type: 'started' })).toEqual({ name: 'In Review', category: 'Active' })
    expect(linearStatus({ name: 'Done', type: 'completed' })).toEqual({ name: 'Done', category: 'Won' })
    expect(linearStatus({ name: 'Canceled', type: 'canceled' })).toEqual({ name: 'Canceled', category: 'Lost' })
    expect(linearStatus({ name: 'Duplicate', type: 'duplicate' })).toEqual({ name: 'Duplicate', category: 'Lost' })
  })

  it('keeps a state of a type it does not know out of the chain without closing it', () => {
    expect(linearStatus({ name: 'Parked', type: 'parked' })).toEqual({ name: 'Parked', category: 'UnStarted' })
  })
})

describe('linear priority', () => {
  it('maps the native levels', () => {
    expect([1, 2, 3, 4, 0].map(linearPriority)).toEqual(['urgent', 'high', 'medium', 'low', 'none'])
  })

  it('is none for a level it does not know', () => {
    expect(linearPriority(7)).toBe('none')
  })
})

describe('linear issue to task', () => {
  it('carries zero and fractional positions scoped to the Linear project', () => {
    for (const sortOrder of [0, -1.5, 2.25]) {
      const task = toTrackerTask(issue('ENG-7', { projectMilestone: { id: 'm1', name: 'MVP', targetDate: null, sortOrder, project: { id: 'p1' } } }))
      expect(task.milestone).toEqual({ label: 'MVP', targetDate: null, trackerOrder: { source: 'linear:p1', value: sortOrder } })
    }
    const task = toTrackerTask(issue('ENG-7', { projectMilestone: { id: 'm1', name: 'MVP', targetDate: null, sortOrder: NaN, project: { id: 'p1' } } }))
    expect(task.milestone?.trackerOrder).toBeUndefined()
  })

  it('dates a done issue by completedAt and a canceled one by canceledAt (BTN-1973)', () => {
    const done = issue('ENG-7', { state: { name: 'Done', type: 'completed' }, completedAt: '2026-01-02T03:04:05.000Z', canceledAt: null })
    expect(toTrackerTask(done).closedAt).toBe('2026-01-02T03:04:05.000Z')
    const canceled = issue('ENG-8', { state: { name: 'Canceled', type: 'canceled' }, completedAt: null, canceledAt: '2026-01-03T00:00:00.000Z' })
    expect(toTrackerTask(canceled).closedAt).toBe('2026-01-03T00:00:00.000Z')
    expect(toTrackerTask(issue('ENG-9', { completedAt: '2026-01-02T03:04:05.000Z' }))).not.toHaveProperty('closedAt')
  })

  it('dates the last change by updatedAt (BTN-2103)', () => {
    expect(toTrackerTask(issue('ENG-7', { updatedAt: '2026-01-02T03:04:05.000Z' })).updatedAt).toBe('2026-01-02T03:04:05.000Z')
    expect(toTrackerTask(issue('ENG-7'))).not.toHaveProperty('updatedAt')
  })

  it('takes the fields the chain needs', () => {
    const raw = issue('ENG-7', {
      title: 'Add login',
      priority: 2,
      state: { name: 'In Progress', type: 'started' },
      labels: { nodes: [{ name: 'Sonnet' }, { name: 'Bug' }] },
      projectMilestone: { id: 'm1', name: 'v1.0', targetDate: '2026-11-01' },
    })
    expect(toTrackerTask(raw)).toEqual({
      id: 'ENG-7',
      title: 'Add login',
      status: { name: 'In Progress', category: 'Active' },
      blockedBy: [],
      parent: null,
      subtasks: 0,
      milestone: { label: 'v1.0', targetDate: Date.parse('2026-11-01') },
      priority: 'high',
      labels: ['Sonnet', 'Bug'],
      estimate: 0,
    })
  })

  it('takes blockers from the inverse blocks relations only', () => {
    const raw = issue('ENG-7', {
      inverseRelations: {
        nodes: [
          { type: 'blocks', issue: { identifier: 'ENG-3' } },
          { type: 'related', issue: { identifier: 'ENG-4' } },
          { type: 'duplicate', issue: { identifier: 'ENG-5' } },
          { type: 'blocks', issue: { identifier: 'OPS-9' } },
        ],
      },
    })
    expect(toTrackerTask(raw).blockedBy).toEqual(['ENG-3', 'OPS-9'])
  })

  it('names the parent and counts the sub-issues', () => {
    const raw = issue('ENG-7', { parent: { identifier: 'ENG-1' }, children: { nodes: [{ id: 'a' }, { id: 'b' }] } })
    expect(toTrackerTask(raw)).toMatchObject({ parent: 'ENG-1', subtasks: 2 })
  })

  it('keeps a milestone without a target date', () => {
    const raw = issue('ENG-7', { projectMilestone: { id: 'm2', name: 'Later', targetDate: null } })
    expect(toTrackerTask(raw).milestone).toEqual({ label: 'Later', targetDate: null })
  })
})

describe('linear card', () => {
  const ref = (identifier: string, type = 'unstarted'): LinearRef => ({ identifier, title: `Issue ${identifier}`, state: { name: 'S', type } })
  const raw = (fields: Partial<LinearCardIssue> = {}): LinearCardIssue => ({
    identifier: 'ENG-5',
    title: 'Issue ENG-5',
    description: 'Body',
    priority: 2,
    state: { name: 'Done', type: 'completed' },
    parent: null,
    relations: { nodes: [] },
    inverseRelations: { nodes: [] },
    labels: { nodes: [{ name: 'bug' }] },
    projectMilestone: { name: 'v1', targetDate: '2026-11-01' },
    comments: { nodes: [] },
    ...fields,
  })

  it('takes the text, labels, priority, milestone and status of the issue', () => {
    expect(toCard(raw({ projectMilestone: { name: 'MVP', targetDate: null, sortOrder: 0, project: { id: 'p1' } } })).milestone)
      .toEqual({ label: 'MVP', targetDate: null, trackerOrder: { source: 'linear:p1', value: 0 } })
    expect(toCard(raw())).toMatchObject({
      id: 'ENG-5',
      description: 'Body',
      labels: ['bug'],
      priority: 'high',
      milestone: { label: 'v1', targetDate: Date.parse('2026-11-01') },
      status: { name: 'Done', category: 'Won' },
      parent: null,
      attachments: [],
    })
    expect(toCard(raw({ description: null, projectMilestone: null })).description).toBe('')
  })

  it("reads the points back as minutes by the team's scale, none where the team estimates nothing", () => {
    expect(toCard(raw({ estimate: 3, team: { issueEstimationType: 'fibonacci' } })).estimate).toBe(20)
    expect(toCard(raw({ estimate: 3, team: { issueEstimationType: 'notUsed' } })).estimate).toBeUndefined()
    expect(toCard(raw()).estimate).toBeUndefined()
  })

  it('reads blocks both ways and related from either side', () => {
    const card = toCard(
      raw({
        parent: ref('ENG-1', 'started'),
        relations: { nodes: [{ type: 'blocks', relatedIssue: ref('ENG-3') }, { type: 'related', relatedIssue: ref('ENG-4') }, { type: 'duplicate', relatedIssue: ref('ENG-9') }] },
        inverseRelations: {
          nodes: [{ type: 'blocks', issue: ref('ENG-2', 'completed') }, { type: 'related', issue: ref('ENG-4') }, { type: 'related', issue: ref('ENG-6') }],
        },
      }),
    )
    expect(card.parent).toEqual({ id: 'ENG-1', title: 'Issue ENG-1', status: { name: 'S', category: 'Active' } })
    expect(card.blockedBy.map((each) => each.id)).toEqual(['ENG-2'])
    expect(card.blockedBy[0]!.status.category).toBe('Won')
    expect(card.blocks.map((each) => each.id)).toEqual(['ENG-3'])
    expect(card.related.map((each) => each.id)).toEqual(['ENG-4', 'ENG-6'])
  })

  it('orders comments by time and leaves the author empty for a removed user', () => {
    const card = toCard(
      raw({
        comments: {
          nodes: [
            { user: null, createdAt: '2026-10-02T10:00:00Z', body: 'second' },
            { user: { name: 'Jane Roe' }, createdAt: '2026-10-01T10:00:00Z', body: 'first' },
          ],
        },
      }),
    )
    expect(card.comments).toEqual([
      { author: 'Jane Roe', at: Date.parse('2026-10-01T10:00:00Z'), text: 'first' },
      { author: null, at: Date.parse('2026-10-02T10:00:00Z'), text: 'second' },
    ])
  })
})

describe('linear ready state', () => {
  const states: TeamStateDoc[] = [
    { id: 'a', name: 'Backlog', type: 'backlog', position: 0 },
    { id: 'c', name: 'Selected', type: 'unstarted', position: 2 },
    { id: 'b', name: 'Todo', type: 'unstarted', position: 1 },
    { id: 'd', name: 'Done', type: 'completed', position: 3 },
  ]

  it('moves a backlog task to the first unstarted state by position', () => {
    expect(readyState({ name: 'Backlog', type: 'backlog' }, states)?.id).toBe('b')
  })

  it('leaves a task that is not in the backlog alone', () => {
    expect(readyState({ name: 'Todo', type: 'unstarted' }, states)).toBeNull()
    expect(readyState({ name: 'Triage', type: 'triage' }, states)).toBeNull()
  })

  it('fails for a team without an unstarted state', () => {
    expect(() => readyState({ name: 'Backlog', type: 'backlog' }, [states[0]!])).toThrow(/unstarted/)
  })

  it('moves a ready or started task back to the first backlog state by position', () => {
    const team = [...states, { id: 'e', name: 'Icebox', type: 'backlog', position: 4 }]
    expect(backlogState({ name: 'Todo', type: 'unstarted' }, team)?.id).toBe('a')
    expect(backlogState({ name: 'In Progress', type: 'started' }, team)?.id).toBe('a')
  })

  it('leaves a task in the backlog, in triage or closed alone', () => {
    expect(backlogState({ name: 'Backlog', type: 'backlog' }, states)).toBeNull()
    expect(backlogState({ name: 'Triage', type: 'triage' }, states)).toBeNull()
    expect(backlogState({ name: 'Done', type: 'completed' }, states)).toBeNull()
  })

  it('fails for a team without a backlog state', () => {
    expect(() => backlogState({ name: 'Todo', type: 'unstarted' }, states.slice(1))).toThrow(/backlog/)
  })
})
