import { describe, expect, it } from 'vitest'
import { labelRule, mergeEffect } from './labelRules.js'

const rules = { requiredLabels: ['Agent'], excludedLabels: ['Manual', 'Вручную'] }

describe('labelRule', () => {
  it('names the rule of a label, ignoring case', () => {
    expect(labelRule(rules, 'manual')).toBe('excluded')
    expect(labelRule(rules, ' AGENT ')).toBe('required')
    expect(labelRule(rules, 'Docs')).toBeNull()
  })
})

describe('mergeEffect', () => {
  it('is nothing between two labels of one rule or of none', () => {
    expect(mergeEffect(rules, 'Вручную', 'Manual')).toBeNull()
    expect(mergeEffect(rules, 'Docs', 'UI')).toBeNull()
  })

  it('is the rule that moves with the label, or the one the merged tasks meet', () => {
    expect(mergeEffect(rules, 'Manual', 'Docs')).toEqual({ kind: 'moves', rule: 'excluded' })
    expect(mergeEffect(rules, 'Docs', 'Manual')).toEqual({ kind: 'meets', rule: 'excluded' })
    expect(mergeEffect(rules, 'Docs', 'Agent')).toEqual({ kind: 'meets', rule: 'required' })
  })
})
