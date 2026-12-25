import { describe, expect, it } from 'vitest'
import { APPROVAL_LABEL, DEFAULT_RULES } from '../chain/rules.js'
import { cardOf, cardSubtree, type TrackerCard, type TrackerMoves } from './card.js'

const ALL: TrackerMoves = { ready: true, unready: true, relabel: true, comment: true }
const NONE: TrackerMoves = { ready: false, unready: false, relabel: false, comment: false }

const raw = (fields: Partial<TrackerCard> = {}): TrackerCard => ({
  id: 'ABC-1',
  title: 'Title',
  description: '',
  status: { name: 'Backlog', category: 'UnStarted' },
  priority: 'none',
  labels: [],
  milestone: null,
  parent: null,
  blockedBy: [],
  blocks: [],
  related: [],
  comments: [],
  attachments: [],
  ...fields,
})

describe('cardOf', () => {
  it('tells what each label means to Even Keel', () => {
    const card = cardOf(raw({ labels: ['Claude | opus', 'Вопрос', 'manual', 'UI'] }), { ...DEFAULT_RULES, excludedLabels: ['Manual'] }, ALL)
    expect(card.labels).toEqual([
      { name: 'Claude | opus', role: null },
      { name: 'Вопрос', role: 'question' },
      { name: 'manual', role: 'excluded' },
      { name: 'UI', role: null },
    ])
  })

  it('offers the move to ToDo only for a task in a backlog status of a tracker that can do it', () => {
    expect(cardOf(raw(), DEFAULT_RULES, ALL).ready).toBe(true)
    expect(cardOf(raw(), DEFAULT_RULES, NONE).ready).toBe(false)
    expect(cardOf(raw({ status: { name: 'Todo', category: 'ToDo' } }), DEFAULT_RULES, ALL).ready).toBe(false)
  })

  it('offers "Into the chain" for an open task without the required label where the tracker can label it', () => {
    const rules = { ...DEFAULT_RULES, requiredLabels: ['Agent'], excludedLabels: ['Manual'] }
    const todo = { status: { name: 'Open', category: 'ToDo' as const } }
    expect(cardOf(raw(todo), rules, { ...NONE, relabel: true }).ready).toBe(true)
    expect(cardOf(raw(todo), rules, NONE).ready).toBe(false)
    expect(cardOf(raw({ ...todo, labels: ['agent'] }), rules, ALL).ready).toBe(false)
    expect(cardOf(raw({ ...todo, labels: ['Manual'] }), rules, ALL).ready).toBe(false)
    expect(cardOf(raw({ status: { name: 'Closed', category: 'Won' } }), rules, ALL).ready).toBe(false)
  })

  it('offers "To the backlog" for a ready or started task, or one with the required label where the tracker can take it off', () => {
    const rules = { ...DEFAULT_RULES, requiredLabels: ['Agent'] }
    const todo = { status: { name: 'Todo', category: 'ToDo' as const } }
    expect(cardOf(raw(todo), DEFAULT_RULES, { ...NONE, unready: true }).unready).toBe(true)
    expect(cardOf(raw({ status: { name: 'Doing', category: 'Active' } }), DEFAULT_RULES, ALL).unready).toBe(true)
    expect(cardOf(raw(), DEFAULT_RULES, ALL).unready).toBe(false)
    expect(cardOf(raw(todo), DEFAULT_RULES, { ...NONE, relabel: true }).unready).toBe(false)
    expect(cardOf(raw({ ...todo, labels: ['Agent'] }), rules, { ...NONE, relabel: true }).unready).toBe(true)
    expect(cardOf(raw({ status: { name: 'Closed', category: 'Won' }, labels: ['Agent'] }), rules, ALL).unready).toBe(false)
  })

  it('takes an answer to a question only on a task outside the chain that the answer brings back (BTN-2431)', () => {
    const answerable = (fields: Partial<TrackerCard>, rules = DEFAULT_RULES, can = ALL) => cardOf(raw(fields), rules, can).answerable
    const todo = { status: { name: 'Todo', category: 'ToDo' as const } }
    expect(answerable({ labels: ['question'] })).toBe(true)
    expect(answerable({ labels: ['UI'] })).toBe(false)
    expect(answerable({ ...todo, labels: ['Question'] })).toBe(false)
    expect(answerable({ status: { name: 'Closed', category: 'Won' }, labels: ['Question'] })).toBe(false)
    // The question label itself keeps the task out, or the entry label is missing.
    expect(answerable({ ...todo, labels: ['Question'] }, { ...DEFAULT_RULES, excludedLabels: ['question'] })).toBe(true)
    expect(answerable({ ...todo, labels: ['Question'] }, { ...DEFAULT_RULES, requiredLabels: ['Agent'] }, { ...ALL, ready: false })).toBe(true)
    // Another label keeps it out: the answer would not bring it back.
    expect(answerable({ labels: ['Question', 'Manual'] }, { ...DEFAULT_RULES, excludedLabels: ['Manual', 'Question'] })).toBe(false)
    expect(answerable({ labels: ['Question'] }, DEFAULT_RULES, { ...ALL, comment: false })).toBe(false)
    expect(answerable({ labels: ['Question'] }, DEFAULT_RULES, { ...ALL, relabel: false })).toBe(false)
  })

  it('names the required labels when the task has none of them', () => {
    const rules = { ...DEFAULT_RULES, requiredLabels: ['Agent', 'Bot'] }
    expect(cardOf(raw({ labels: ['UI'] }), rules, ALL).requires).toEqual(['Agent', 'Bot'])
    const card = cardOf(raw({ labels: ['agent'] }), rules, ALL)
    expect(card.requires).toEqual([])
    expect(card.labels).toEqual([{ name: 'agent', role: 'required' }])
    expect(cardOf(raw(), DEFAULT_RULES, ALL).requires).toEqual([])
  })

  it('asks the approval label of an outsider\'s task and lets "Into the chain" put it on (BTN-1123)', () => {
    const todo = { status: { name: 'Open', category: 'ToDo' as const } }
    const waiting = cardOf(raw({ ...todo, outsider: true }), DEFAULT_RULES, { ...NONE, relabel: true })
    expect(waiting.requires).toEqual([APPROVAL_LABEL])
    expect(waiting.ready).toBe(true)
    const approved = cardOf(raw({ ...todo, outsider: true, labels: [APPROVAL_LABEL] }), DEFAULT_RULES, { ...NONE, relabel: true })
    expect(approved.requires).toEqual([])
    expect(approved.labels).toEqual([{ name: APPROVAL_LABEL, role: 'required' }])
    expect(approved.unready).toBe(true)
  })

  it('says whether the tracker can write the labels', () => {
    expect(cardOf(raw(), DEFAULT_RULES, ALL).relabel).toBe(true)
    expect(cardOf(raw(), DEFAULT_RULES, NONE).relabel).toBe(false)
  })

  it('offers the milestones in the chain order, or none when the tracker cannot move a task', () => {
    const choices = [
      { id: 'm3', label: 'v0.10', targetDate: null },
      { id: 'm1', label: 'v0.2', targetDate: 2 },
      { id: 'm2', label: 'Later', targetDate: 1 },
    ]
    const card = cardOf(raw(), DEFAULT_RULES, ALL, { current: 'm1', choices })
    expect(card.milestones).toEqual({ current: 'm1', choices: [choices[2], choices[1], choices[0]] })
    expect(cardOf(raw(), DEFAULT_RULES, ALL).milestones).toBeNull()
  })

  it('orders milestone choices by their tracker positions before date and name', () => {
    const choices = [
      { id: 'ga', label: 'GA', targetDate: 1, trackerOrder: { source: 'linear:p1', value: 2 } },
      { id: 'mvp', label: 'MVP', targetDate: null, trackerOrder: { source: 'linear:p1', value: 0 } },
      { id: 'beta', label: 'Beta', targetDate: 2, trackerOrder: { source: 'linear:p1', value: 1 } },
    ]
    expect(cardOf(raw(), DEFAULT_RULES, ALL, { current: 'mvp', choices }).milestones?.choices.map((each) => each.id))
      .toEqual(['mvp', 'beta', 'ga'])
  })

  it('sends a file without its own link through the service', () => {
    const card = cardOf(
      raw({
        id: 'ABC-1',
        attachments: [
          { file: 'shot 1.png', name: 'shot 1.png', type: 'image/png', size: 10, url: null },
          { file: 'clip', name: 'clip.mp4', type: 'video/mp4', size: 20, url: 'https://example.com/clip.mp4' },
        ],
      }),
      DEFAULT_RULES,
      ALL,
    )
    expect(card.attachments.map((each) => each.url)).toEqual(['/api/tasks/ABC-1/files/shot%201.png', 'https://example.com/clip.mp4'])
  })
})

describe('cardSubtree', () => {
  const descendants = [
    { id: 'ABC-2', estimate: 30 },
    { id: 'ABC-3', estimate: null },
    { id: 'ABC-4', estimate: 15 },
  ]

  it('sums the estimates and times of the task and every subtask, leaving out those without one', () => {
    expect(cardSubtree({ id: 'ABC-1', estimate: 10, descendants }, { 'ABC-1': 60, 'ABC-3': 600, 'ABC-9': 5 })).toEqual({ estimate: 55, activeS: 660 })
  })

  it('counts the subtasks alone when the parent has no estimate and no time of its own', () => {
    expect(cardSubtree({ id: 'ABC-1', estimate: null, descendants }, { 'ABC-2': 120 })).toEqual({ estimate: 45, activeS: 120 })
  })

  it('gives null where none has a value or Tally gave nothing', () => {
    const bare = [{ id: 'ABC-2', estimate: null }]
    expect(cardSubtree({ id: 'ABC-1', descendants: bare }, {})).toEqual({ estimate: null, activeS: null })
    expect(cardSubtree({ id: 'ABC-1', estimate: 10, descendants: bare }, null)).toEqual({ estimate: 10, activeS: null })
  })

  it('gives nothing to a card without descendants', () => {
    expect(cardSubtree({ id: 'ABC-1', estimate: 10 }, { 'ABC-1': 60 })).toBeUndefined()
  })
})
