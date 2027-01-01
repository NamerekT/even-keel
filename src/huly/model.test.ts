import { describe, expect, it } from 'vitest'
import { fakeTask } from '../tracker/fixture.js'
import type { TaskStatus } from '../tracker/model.js'
import {
  answersAfter,
  backlogStatus,
  cardLinks,
  closingStatus,
  labeled,
  latestMessages,
  milestonesOf,
  missingBlockers,
  hulyPriority,
  hulyStatuses,
  namedStatus,
  personName,
  readyStatus,
  toCard,
  toTasks,
  vocabularyOf,
  type HulyCardDocs,
  type HulyIssueDoc,
  type HulyStatusDoc,
} from './model.js'

const statuses: HulyStatusDoc[] = [
  { _id: 'tracker:status:Backlog', name: 'Backlog', category: 'task:statusCategory:UnStarted' },
  { _id: 'tracker:status:Todo', name: 'Todo', category: 'task:statusCategory:ToDo' },
  { _id: 'tracker:status:InProgress', name: 'In Progress', category: 'task:statusCategory:Active' },
  { _id: 'custom-review', name: 'In Review', category: 'task:statusCategory:Active' },
  { _id: 'tracker:status:Done', name: 'Done', category: 'task:statusCategory:Won' },
  { _id: 'tracker:status:Canceled', name: 'Canceled', category: 'task:statusCategory:Lost' },
]

const issue = (id: string, identifier: string, status: string, blockedBy?: string[]): HulyIssueDoc => ({
  _id: id,
  identifier,
  title: `Title of ${identifier}`,
  status,
  ...(blockedBy === undefined ? {} : { blockedBy: blockedBy.map((_id) => ({ _id, _class: 'tracker:class:Issue' })) }),
})

describe('toTasks', () => {
  it('dates the last change by modifiedOn (BTN-2103)', () => {
    const [dated, bare] = toTasks([{ ...issue('i1', 'ABC-1', 'custom-review'), modifiedOn: Date.UTC(2026, 0, 2, 3, 4, 5) }, issue('i2', 'ABC-2', 'custom-review')], statuses, new Map(), [])
    expect(dated!.updatedAt).toBe('2026-01-02T03:04:05.000Z')
    expect(bare).not.toHaveProperty('updatedAt')
  })

  it('maps an issue to a task with its status name and category', () => {
    const tasks = toTasks([issue('i1', 'ABC-1', 'custom-review')], statuses, new Map(), [])
    expect(tasks).toEqual([
      {
        id: 'ABC-1',
        title: 'Title of ABC-1',
        status: { name: 'In Review', category: 'Active' },
        blockedBy: [],
        parent: null,
        subtasks: 0,
        milestone: null,
        priority: 'none',
        labels: [],
        estimate: null,
      },
    ])
  })

  it('reads the Huly priority and treats an unknown one as none', () => {
    const issues = [undefined, 0, 1, 2, 3, 4, 7].map((priority, index) => ({
      ...issue(`i${index}`, `ABC-${index}`, 'tracker:status:Todo'),
      ...(priority === undefined ? {} : { priority }),
    }))
    const tasks = toTasks(issues, statuses, new Map(), [])
    expect(tasks.map((task) => task.priority)).toEqual(['none', 'none', 'urgent', 'high', 'medium', 'low', 'none'])
  })

  it('gathers the label titles of each issue', () => {
    const issues = ['i1', 'i2'].map((id, index) => issue(id, `ABC-${index + 1}`, 'tracker:status:Todo'))
    const labels = [
      { attachedTo: 'i1', title: 'Sonnet' },
      { attachedTo: 'i1', title: 'Bug' },
    ]
    expect(toTasks(issues, statuses, new Map(), [], labels).map((task) => task.labels)).toEqual([['Sonnet', 'Bug'], []])
  })

  it('reads the direct parent (the first of the chain to the root), the number of sub-issues and the estimate, an estimate of 0 is none', () => {
    const issues: HulyIssueDoc[] = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), subIssues: 2, estimation: 0 },
      { ...issue('i2', 'ABC-2', 'tracker:status:Todo'), parents: [{ identifier: 'ABC-1' }, { identifier: 'ABC-0' }], estimation: 1.5 },
    ]
    const tasks = toTasks(issues, statuses, new Map(), [])
    expect(tasks.map(({ parent, subtasks, estimate }) => ({ parent, subtasks, estimate }))).toEqual([
      { parent: null, subtasks: 2, estimate: null },
      { parent: 'ABC-1', subtasks: 0, estimate: 1.5 },
    ])
  })

  it('names the component of an issue by its label, and none for one without or of an unknown component', () => {
    const issues: HulyIssueDoc[] = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), component: 'c-ui' },
      issue('i2', 'ABC-2', 'tracker:status:Todo'),
      { ...issue('i3', 'ABC-3', 'tracker:status:Todo'), component: 'c-gone' },
    ]
    const tasks = toTasks(issues, statuses, new Map(), [], [], [{ _id: 'c-ui', label: 'UI' }])
    expect(tasks.map((task) => task.component)).toEqual(['UI', undefined, undefined])
    expect('component' in tasks[1]!).toBe(false)
  })

  it('gives each issue of a three-level tree its nearest parent', () => {
    const issues: HulyIssueDoc[] = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), subIssues: 1 },
      { ...issue('i2', 'ABC-2', 'tracker:status:Todo'), subIssues: 1, parents: [{ identifier: 'ABC-1' }] },
      { ...issue('i3', 'ABC-3', 'tracker:status:Todo'), parents: [{ identifier: 'ABC-2' }, { identifier: 'ABC-1' }] },
    ]
    expect(toTasks(issues, statuses, new Map(), []).map((task) => task.parent)).toEqual([null, 'ABC-1', 'ABC-2'])
  })

  it('resolves blockers to identifiers from the issues themselves and from the extra lookup', () => {
    const tasks = toTasks(
      [issue('i1', 'ABC-1', 'tracker:status:Backlog'), issue('i2', 'ABC-2', 'tracker:status:Todo', ['i1', 'i0'])],
      statuses,
      new Map([['i0', 'ABC-0']]),
      [],
    )
    expect(tasks[1]?.blockedBy).toEqual(['ABC-1', 'ABC-0'])
  })

  it('drops blockers that no longer exist', () => {
    const tasks = toTasks([issue('i2', 'ABC-2', 'tracker:status:Todo', ['gone'])], statuses, new Map(), [])
    expect(tasks[0]?.blockedBy).toEqual([])
  })

  it('attaches the milestone of an issue and leaves it null when missing or unknown', () => {
    const issues = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), milestone: 'm1' },
      { ...issue('i2', 'ABC-2', 'tracker:status:Todo'), milestone: null },
      { ...issue('i3', 'ABC-3', 'tracker:status:Todo'), milestone: 'gone' },
    ]
    const tasks = toTasks(issues, statuses, new Map(), [{ _id: 'm1', label: 'v0.1', targetDate: 1000 }])
    expect(tasks.map((task) => task.milestone)).toEqual([{ label: 'v0.1', targetDate: 1000 }, null, null])
  })

  it('fails loudly on a status it does not know', () => {
    expect(() => toTasks([issue('i1', 'ABC-1', 'nope')], statuses, new Map(), [])).toThrow(/ABC-1.*nope/)
  })

  it('fails loudly on a status without a known category', () => {
    const odd = [...statuses, { _id: 'odd', name: 'Odd', category: 'task:statusCategory:Weird' }]
    expect(() => toTasks([issue('i1', 'ABC-1', 'odd')], odd, new Map(), [])).toThrow(/Odd/)
  })
})

describe('missingBlockers', () => {
  it('lists blocker ids that are not among the fetched issues, once each', () => {
    const issues = [
      issue('i1', 'ABC-1', 'tracker:status:Backlog', ['i0']),
      issue('i2', 'ABC-2', 'tracker:status:Todo', ['i1', 'i0', 'i9']),
    ]
    expect(missingBlockers(issues)).toEqual(['i0', 'i9'])
  })
})

describe('milestonesOf', () => {
  it('lists each milestone of the given issues once, skipping issues without one', () => {
    const issues: HulyIssueDoc[] = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), milestone: 'm1' },
      { ...issue('i2', 'ABC-2', 'tracker:status:Todo'), milestone: 'm2' },
      { ...issue('i3', 'ABC-3', 'tracker:status:Todo'), milestone: 'm1' },
      { ...issue('i4', 'ABC-4', 'tracker:status:Todo'), milestone: null },
      issue('i5', 'ABC-5', 'tracker:status:Todo'),
    ]
    expect(milestonesOf(issues)).toEqual(['m1', 'm2'])
  })
})

describe('closingStatus', () => {
  const custom: HulyStatusDoc = { _id: 'custom-shipped', name: 'Shipped', category: 'task:statusCategory:Won' }

  it('moves an open issue to the Won status of its project', () => {
    expect(closingStatus('tracker:status:InProgress', statuses, null)).toBe('tracker:status:Done')
    expect(closingStatus('custom-review', [...statuses, custom], ['tracker:status:Todo', 'custom-shipped'])).toBe('custom-shipped')
  })

  it('leaves an issue that is already done or canceled alone', () => {
    expect(closingStatus('tracker:status:Done', statuses, null)).toBeNull()
    expect(closingStatus('tracker:status:Canceled', statuses, null)).toBeNull()
  })

  it('fails when the project has no Won status', () => {
    expect(() => closingStatus('tracker:status:Todo', statuses, ['tracker:status:Todo'])).toThrow(/no done status/)
  })

  it('moves to the Won status of the name picked, and to no other', () => {
    expect(closingStatus('tracker:status:InProgress', [...statuses, custom], null, 'shipped')).toBe('custom-shipped')
    expect(closingStatus('tracker:status:Done', [...statuses, custom], null, 'Shipped')).toBeNull()
    expect(() => closingStatus('tracker:status:InProgress', [...statuses, custom], ['tracker:status:Done'], 'Shipped')).toThrow('huly: the project has no status "Shipped"')
    expect(() => closingStatus('tracker:status:InProgress', statuses, null, 'Canceled')).toThrow('huly: "Canceled" is not a done status, it is Lost')
  })
})

describe('namedStatus', () => {
  it('finds the status of the name among the project’s, ignoring case', () => {
    expect(namedStatus(' in review ', statuses, null)?._id).toBe('custom-review')
    expect(namedStatus('In Review', statuses, ['tracker:status:Todo', 'tracker:status:InProgress'])).toBeNull()
    expect(namedStatus('Shipped', statuses, null)).toBeNull()
  })
})

describe('hulyStatuses', () => {
  it('gives every status of the workspace a name once, leaving out ones of an unknown category', () => {
    const other = { _id: 'other-done', name: 'done', category: 'task:statusCategory:Won' }
    const odd = { _id: 'odd', name: 'Odd', category: 'recruit:category:Hired' }
    expect(hulyStatuses([...statuses, other, odd]).map((status) => status.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'])
  })
})

describe('readyStatus', () => {
  const custom: HulyStatusDoc = { _id: 'custom-ready', name: 'Ready', category: 'task:statusCategory:ToDo' }

  it('moves a backlog issue to the first ToDo status of its project', () => {
    expect(readyStatus('tracker:status:Backlog', statuses, null)?._id).toBe('tracker:status:Todo')
    expect(readyStatus('tracker:status:Backlog', [...statuses, custom], ['tracker:status:Backlog', 'custom-ready', 'tracker:status:Todo'])?._id).toBe(
      'custom-ready',
    )
  })

  it('leaves an issue that is past the backlog alone', () => {
    expect(readyStatus('tracker:status:Todo', statuses, null)).toBeNull()
    expect(readyStatus('tracker:status:Done', statuses, null)).toBeNull()
  })

  it('fails when the project has no ToDo status', () => {
    expect(() => readyStatus('tracker:status:Backlog', statuses, ['tracker:status:Backlog'])).toThrow(/no ToDo status/)
  })
})

describe('backlogStatus', () => {
  it('moves a ready or started issue to the first backlog status of its project', () => {
    expect(backlogStatus('tracker:status:Todo', statuses, null)?._id).toBe('tracker:status:Backlog')
    expect(backlogStatus('tracker:status:InProgress', statuses, null)?._id).toBe('tracker:status:Backlog')
  })

  it('leaves an issue in the backlog or closed alone', () => {
    expect(backlogStatus('tracker:status:Backlog', statuses, null)).toBeNull()
    expect(backlogStatus('tracker:status:Done', statuses, null)).toBeNull()
  })

  it('fails when the project has no backlog status', () => {
    expect(() => backlogStatus('tracker:status:Todo', statuses, ['tracker:status:Todo'])).toThrow(/no backlog status/)
  })
})

describe('hulyPriority', () => {
  it('stores a priority as Huly’s index', () => {
    expect(['none', 'urgent', 'high', 'medium', 'low'].map((each) => hulyPriority(each as never))).toEqual([0, 1, 2, 3, 4])
  })
})

describe('personName', () => {
  it('turns the stored "Last,First" into "First Last"', () => {
    expect(personName('Doe,John')).toBe('John Doe')
    expect(personName('Doe')).toBe('Doe')
    expect(personName(' ,John ')).toBe('John')
  })
})

describe('toCard', () => {
  const ref = (_id: string) => ({ _id, _class: 'tracker:class:Issue' })
  const docs = (fields: Partial<HulyCardDocs> = {}): HulyCardDocs => ({
    issue: { ...issue('i1', 'ABC-1', 'tracker:status:Backlog'), attachedTo: 'tracker:ids:NoParent' },
    description: '',
    statuses,
    linked: [],
    blocks: [],
    milestones: [],
    components: [],
    labels: [],
    comments: [],
    replies: [],
    people: new Map(),
    attachments: [],
    subIssues: [],
    ...fields,
  })

  it('lists the sub-issues with their status and milestone (BTN-1152)', () => {
    const child = (id: string, status: TaskStatus, milestone: string | null) => fakeTask(id, { status, parent: 'ABC-1', milestone: milestone === null ? null : { label: milestone, targetDate: null } })
    const card = toCard(docs({ subIssues: [child('ABC-2', { name: 'Done', category: 'Won' }, null), child('ABC-3', { name: 'Todo', category: 'ToDo' }, 'v0.3')] }))
    expect(card.subtasks).toEqual([
      { id: 'ABC-2', title: 'ABC-2', status: { name: 'Done', category: 'Won' }, milestone: null },
      { id: 'ABC-3', title: 'ABC-3', status: { name: 'Todo', category: 'ToDo' }, milestone: 'v0.3' },
    ])
  })

  it('maps the issue with its description, priority, milestone and labels', () => {
    const card = toCard(
      docs({
        issue: { ...issue('i1', 'ABC-1', 'tracker:status:Backlog'), priority: 2, milestone: 'm1', attachedTo: 'tracker:ids:NoParent' },
        description: '# Goal',
        milestones: [{ _id: 'm1', label: 'v0.2', targetDate: 1_800_000_000_000 }],
        labels: [
          { attachedTo: 'i1', title: 'Opus' },
          { attachedTo: 'other', title: 'UI' },
        ],
      }),
    )
    expect(card).toEqual({
      id: 'ABC-1',
      title: 'Title of ABC-1',
      description: '# Goal',
      status: { name: 'Backlog', category: 'UnStarted' },
      priority: 'high',
      labels: ['Opus'],
      milestone: { label: 'v0.2', targetDate: 1_800_000_000_000 },
      parent: null,
      blockedBy: [],
      blocks: [],
      related: [],
      comments: [],
      attachments: [],
      subtasks: [],
    })
  })

  it('reads the estimate in hours back as minutes', () => {
    expect(toCard(docs({ issue: { ...issue('i1', 'ABC-1', 'tracker:status:Backlog'), estimation: 0.33 } })).estimate).toBe(20)
    expect(toCard(docs({ issue: { ...issue('i1', 'ABC-1', 'tracker:status:Backlog'), estimation: 0 } })).estimate).toBeUndefined()
  })

  it('names the component of the issue by its label, and none for one without (BTN-2776)', () => {
    const components = [{ _id: 'c-ui', label: 'UI' }]
    const part = { ...issue('i1', 'ABC-1', 'tracker:status:Backlog'), component: 'c-ui' }
    expect(toCard(docs({ issue: part, components })).component).toBe('UI')
    expect('component' in toCard(docs({ components }))).toBe(false)
  })

  it('links the parent, blockers, blocked and related issues it got', () => {
    const card = toCard(
      docs({
        issue: {
          ...issue('i1', 'ABC-1', 'tracker:status:Backlog', ['i2', 'gone']),
          attachedTo: 'i5',
          relations: [ref('i4'), { _id: 'd1', _class: 'document:class:Document' }],
        },
        linked: [issue('i2', 'ABC-2', 'tracker:status:Done'), issue('i4', 'ABC-4', 'tracker:status:Todo'), issue('i5', 'ABC-5', 'tracker:status:InProgress')],
        blocks: ['i3'],
      }),
    )
    expect(card.parent).toEqual({ id: 'ABC-5', title: 'Title of ABC-5', status: { name: 'In Progress', category: 'Active' } })
    expect(card.blockedBy).toEqual([{ id: 'ABC-2', title: 'Title of ABC-2', status: { name: 'Done', category: 'Won' } }])
    expect(card.related.map((each) => each.id)).toEqual(['ABC-4'])
    expect(card.blocks).toEqual([])
  })

  it('lists the issues it blocks from the ones fetched for that', () => {
    const card = toCard(docs({ linked: [issue('i3', 'ABC-3', 'tracker:status:Todo')], blocks: ['i3'] }))
    expect(card.blocks.map((each) => each.id)).toEqual(['ABC-3'])
  })

  it('orders the comments by time and names their authors', () => {
    const card = toCard(
      docs({
        comments: [
          { _id: 'c2', createdBy: 's2', createdOn: 20, text: 'second' },
          { _id: 'c1', createdBy: 's1', createdOn: 10, text: 'first' },
          { _id: 'c3', createdBy: 'unknown', createdOn: 30, text: 'third' },
        ],
        people: new Map([
          ['s1', 'Doe,John'],
          ['s2', 'Roe,Jane'],
        ]),
      }),
    )
    expect(card.comments).toEqual([
      { author: 'John Doe', at: 10, text: 'first' },
      { author: 'Jane Roe', at: 20, text: 'second' },
      { author: null, at: 30, text: 'third' },
    ])
  })

  it('puts the replies of a thread under their comment, oldest first', () => {
    const card = toCard(
      docs({
        comments: [
          { _id: 'c2', createdOn: 30, text: 'later' },
          { _id: 'c1', createdBy: 's1', createdOn: 10, text: 'question' },
        ],
        replies: [
          { _id: 'r2', attachedTo: 'c1', createdBy: 's2', createdOn: 25, text: 'more' },
          { _id: 'r1', attachedTo: 'c1', createdBy: 's2', createdOn: 20, text: 'answer' },
        ],
        people: new Map([
          ['s1', 'Doe,John'],
          ['s2', 'Roe,Jane'],
        ]),
      }),
    )
    expect(card.comments).toEqual([
      {
        author: 'John Doe',
        at: 10,
        text: 'question',
        replies: [
          { author: 'Jane Roe', at: 20, text: 'answer' },
          { author: 'Jane Roe', at: 25, text: 'more' },
        ],
      },
      { author: null, at: 30, text: 'later' },
    ])
  })

  it('lists the files of the issue and its comments, oldest first, to be fetched through the service', () => {
    const card = toCard(
      docs({
        attachments: [
          { file: 'b2', name: 'clip.mp4', type: 'video/mp4', size: 20, modifiedOn: 30, createdOn: 20 },
          { file: 'b1', name: 'shot.png', type: 'image/png', size: 10, modifiedOn: 10 },
          { file: 'b3', name: 'notes', modifiedOn: 40 },
        ],
      }),
    )
    expect(card.attachments).toEqual([
      { file: 'b1', name: 'shot.png', type: 'image/png', size: 10, url: null },
      { file: 'b2', name: 'clip.mp4', type: 'video/mp4', size: 20, url: null },
      { file: 'b3', name: 'notes', type: '', size: 0, url: null },
    ])
  })
})

describe('answersAfter', () => {
  const doc = (_id: string, createdOn: number, attachedTo = 'i1') => ({ _id, createdOn, attachedTo })

  it('merges the later comments with the replies in their threads and the question thread by time', () => {
    const question = doc('q', 10)
    const comments = [doc('c0', 5), question, doc('c3', 50), doc('c2', 30)]
    const replies = [doc('r1', 40, 'q'), doc('r2', 35, 'c2'), doc('r3', 45, 'c0')]
    expect(answersAfter(question, comments, replies).map((each) => each._id)).toEqual(['c2', 'r2', 'r1', 'c3'])
  })

  it('gives a reply in the question thread with no later comment', () => {
    const question = doc('q', 10)
    expect(answersAfter(question, [], [doc('r1', 20, 'q')]).map((each) => each._id)).toEqual(['r1'])
  })
})

describe('cardLinks', () => {
  it('lists the ids of the parent, blockers and related issues', () => {
    expect(
      cardLinks({
        ...issue('i1', 'ABC-1', 'tracker:status:Todo', ['i2']),
        attachedTo: 'i5',
        relations: [
          { _id: 'i4', _class: 'tracker:class:Issue' },
          { _id: 'd1', _class: 'document:class:Document' },
        ],
      }),
    ).toEqual(['i5', 'i2', 'i4'])
    expect(cardLinks({ ...issue('i1', 'ABC-1', 'tracker:status:Todo'), attachedTo: 'tracker:ids:NoParent' })).toEqual([])
  })
})

describe('vocabularyOf', () => {
  it('names the statuses of the project type in its order with their categories and the workspace labels once each', () => {
    const allowed = ['tracker:status:Todo', 'tracker:status:Backlog', 'custom-review', 'tracker:status:Done']
    expect(vocabularyOf(statuses, allowed, [{ title: 'UI' }, { title: 'Bug' }, { title: 'UI' }])).toEqual({
      statuses: [
        { name: 'Todo', category: 'ToDo' },
        { name: 'Backlog', category: 'UnStarted' },
        { name: 'In Review', category: 'Active' },
        { name: 'Done', category: 'Won' },
      ],
      labels: ['UI', 'Bug'],
    })
  })

  it('gives the descriptions of the labels as their meanings (BTN-2279)', () => {
    expect(vocabularyOf(statuses, null, [{ title: 'UI', description: '' }, { title: 'Bug', description: 'broken' }]).labelMeanings).toEqual({ Bug: 'broken' })
  })

  it('names every status when the project type is unknown', () => {
    expect(vocabularyOf(statuses, null, []).statuses.map((status) => status.name)).toEqual(statuses.map((doc) => doc.name))
  })
})

describe('labeled', () => {
  it('lists the ids of issues that carry any label', () => {
    const issues: HulyIssueDoc[] = [
      { ...issue('i1', 'ABC-1', 'tracker:status:Todo'), labels: 2 },
      { ...issue('i2', 'ABC-2', 'tracker:status:Todo'), labels: 0 },
      issue('i3', 'ABC-3', 'tracker:status:Todo'),
    ]
    expect(labeled(issues)).toEqual(['i1'])
  })
})

describe('latestMessages', () => {
  it('keeps the newest message of each issue', () => {
    const messages = [
      { attachedTo: 'a', createdOn: 2, message: 'a2' },
      { attachedTo: 'b', createdOn: 1, message: 'b1' },
      { attachedTo: 'a', createdOn: 3, message: 'a3' },
      { attachedTo: 'a', createdOn: 1, message: 'a1' },
    ]
    expect(latestMessages(messages)).toEqual(new Map([['a', 'a3'], ['b', 'b1']]))
  })
})
