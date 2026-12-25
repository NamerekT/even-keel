import { describe, expect, it } from 'vitest'
import { parseMemoryFile } from './record.js'

const described = (...lines: string[]) => parseMemoryFile(`---\nname: a\n${lines.join('\n')}\nmetadata:\n  type: feedback\n---\n\nBody.\n`, 'a')

describe('parseMemoryFile', () => {
  it.each(['>', '|', '>-', '|-', '>+', '|+', '>2-', '|-2', '> # folded'])('reads a description written as a %s block in one line', (mark) => {
    const fact = described(`description: ${mark}`, '  never deploy on Friday,', '', '  type: the backup runs then')
    expect(fact).toMatchObject({ name: 'a', description: 'never deploy on Friday, type: the backup runs then', type: 'feedback', body: 'Body.' })
  })

  it('has no description for an empty block, an empty value and no field', () => {
    expect(described('description: >').description).toBe('')
    expect(described('description:').description).toBe('')
    expect(described('description: ""').description).toBe('')
    expect(described().description).toBe('')
  })

  it('keeps a one-line description that only begins as a block mark', () => {
    expect(described('description: > 5 retries is too many').description).toBe('> 5 retries is too many')
  })

  it('marks the first line of a file without frontmatter as a guess, a frontmatter’s description not', () => {
    expect(parseMemoryFile('# Deploy\n\nNever on Friday.\n', 'deploy')).toMatchObject({ name: 'deploy', description: 'Deploy', guessed: true })
    expect(described('description: own').guessed).toBeUndefined()
  })
})
