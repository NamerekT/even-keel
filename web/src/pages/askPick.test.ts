import { describe, expect, it } from 'vitest'
import { permissionAsk } from '../../../src/sessions/permission.js'
import type { Ask, AskQuestion } from '../../../src/sessions/ask.js'
import { NO_PICK, answersOnTap, carriedPicks, chooseLabel, decisionOf, permissionAnswer, pickAnswer, pickedCount, shownPreview, tapOption, toggleOther, typeFreeOther, typeOther } from './askPick.js'

describe('the picks of a question seen again (BTN-1778)', () => {
  const first = { ...single, question: 'First?' }
  const second = { ...single, question: 'Second?' }
  const fromJob: Ask = { id: 'job:1:abc', questions: [first, second], unsaved: true }
  const picked = [chooseLabel(first, NO_PICK, 'A', true), NO_PICK]

  it('keeps what was picked when the same questions come back under another id, as after a restart', () => {
    expect(carriedPicks(fromJob, picked, { id: 'toolu_1', questions: [first, second] })).toEqual(picked)
  })

  it('starts a question with another text afresh', () => {
    expect(carriedPicks(fromJob, picked, { id: 'toolu_2', questions: [second, { ...single, question: 'Third?' }] })).toEqual([NO_PICK, NO_PICK])
    expect(carriedPicks(null, [], { id: 'toolu_2', questions: [first] })).toEqual([NO_PICK])
  })
})

const single = { question: 'Q', header: 'Q', multiSelect: false, options: [] } as unknown as AskQuestion
const multi = { ...single, multiSelect: true } as AskQuestion

describe('the Other pick', () => {
  it('keeps the Other text when another option is picked and Other is chosen again (radio)', () => {
    let pick = toggleOther(single, NO_PICK, true)
    pick = typeOther(pick, 'my own')
    pick = chooseLabel(single, pick, 'A', true)
    expect(pickAnswer(single, pick)).toBe('A')
    pick = toggleOther(single, pick, true)
    expect(pick.other).toBe('my own')
    expect(pickAnswer(single, pick)).toBe('my own')
  })

  it('sends the Other text only while Other is on (checkbox)', () => {
    let pick = chooseLabel(multi, NO_PICK, 'A', true)
    pick = toggleOther(multi, pick, true)
    pick = typeOther(pick, 'extra')
    expect(pickAnswer(multi, pick)).toBe('A, extra')
    pick = toggleOther(multi, pick, false)
    expect(pickAnswer(multi, pick)).toBe('A')
    expect(pick.other).toBe('extra')
    expect(pickAnswer(multi, toggleOther(multi, pick, true))).toBe('A, extra')
  })

  it('an empty Other sends nothing', () => {
    expect(pickAnswer(single, toggleOther(single, NO_PICK, true))).toBe('')
  })
})

const option = (label: string, preview?: string) => ({ label, description: '', ...(preview === undefined ? {} : { preview }) })
const plain = { ...single, options: [option('A'), option('B')] } as AskQuestion
const partly = { ...single, options: [option('A', 'code A'), option('B'), option('C', 'code C')] } as AskQuestion

describe('the preview under the chosen option (BTN-1962)', () => {
  it('shows nothing while no option is chosen', () => {
    expect(partly.options.map((each) => shownPreview(each, NO_PICK))).toEqual([undefined, undefined, undefined])
  })

  it('shows only the chosen option its own preview', () => {
    const pick = chooseLabel(partly, NO_PICK, 'C', true)
    expect(partly.options.map((each) => shownPreview(each, pick))).toEqual([undefined, undefined, 'code C'])
  })

  it('shows nothing for a chosen option without one', () => {
    const pick = chooseLabel(partly, NO_PICK, 'B', true)
    expect(partly.options.map((each) => shownPreview(each, pick))).toEqual([undefined, undefined, undefined])
  })
})

describe('a tap on a phone (BTN-1962)', () => {
  it('answers a single choice at once: the next question, the form on the last', () => {
    expect(tapOption(plain, NO_PICK, 'B', 0, 2)).toEqual({ pick: { ...NO_PICK, labels: ['B'] }, step: 'next' })
    expect(tapOption(plain, NO_PICK, 'B', 1, 2)).toEqual({ pick: { ...NO_PICK, labels: ['B'] }, step: 'submit' })
    expect(answersOnTap(plain)).toBe(true)
  })

  it('only chooses when the options have previews, so the preview opens under it', () => {
    expect(answersOnTap(partly)).toBe(false)
    expect(tapOption(partly, NO_PICK, 'A', 1, 2)).toEqual({ pick: { ...NO_PICK, labels: ['A'] }, step: null })
  })

  it('only toggles an option of a multi-select', () => {
    const many = { ...plain, multiSelect: true } as AskQuestion
    expect(answersOnTap(many)).toBe(false)
    expect(tapOption(many, NO_PICK, 'A', 1, 2).step).toBeNull()
  })

  it('answers with the option over the words typed into Other', () => {
    const typed = typeFreeOther(NO_PICK, 'my own')
    expect(pickAnswer(plain, tapOption(plain, typed, 'A', 0, 1).pick)).toBe('A')
  })
})

describe("the phone's open Other field (BTN-1962)", () => {
  it('answers with what is typed', () => {
    expect(pickAnswer(plain, typeFreeOther(NO_PICK, 'my own'))).toBe('my own')
  })

  it('takes the place of an option chosen before', () => {
    const chosen = chooseLabel(partly, NO_PICK, 'A', true)
    expect(pickAnswer(partly, typeFreeOther(chosen, 'mine'))).toBe('mine')
  })

  it('answers nothing once emptied', () => {
    expect(pickAnswer(plain, typeFreeOther(typeFreeOther(NO_PICK, 'x'), ' '))).toBe('')
  })
})

describe('the count of a multi-select', () => {
  const many = { ...plain, multiSelect: true } as AskQuestion

  it('counts the options and a non-empty Other', () => {
    let pick = chooseLabel(many, NO_PICK, 'A', true)
    pick = chooseLabel(many, pick, 'B', true)
    expect(pickedCount(pick)).toBe(2)
    pick = toggleOther(many, pick, true)
    expect(pickedCount(pick)).toBe(2)
    expect(pickedCount(typeOther(pick, 'extra'))).toBe(3)
  })
})

describe('the decision on a waiting tool call (BTN-2131)', () => {
  const ask = permissionAsk('tool-1', 'Bash', { command: 'npm test' }, 'en')
  const [allow, deny] = ask.questions[0]!.options.map((option) => option.label) as [string, string]

  it('tells Allow from Deny, and no label at all is a denial', () => {
    expect(decisionOf(ask, permissionAnswer(ask, allow))).toBe('allow')
    expect(decisionOf(ask, permissionAnswer(ask, deny))).toBe('deny')
    expect(decisionOf(ask, {})).toBe('deny')
  })

  it('is none for a question of the transcript or a plain message', () => {
    expect(decisionOf({ id: 'toolu_1', questions: [plain] }, { [plain.question]: 'A' })).toBeUndefined()
    expect(decisionOf(null, {})).toBeUndefined()
  })
})
