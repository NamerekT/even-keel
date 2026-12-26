import { describe, expect, it } from 'vitest'
import { chatOf, namedFilesOf } from './unshown.js'

describe('chatOf (BTN-2574)', () => {
  it("is a project chat's session alone", () => {
    expect(chatOf({ project: 'p1', task: 'chat-0a1b2c3d4e5f' })).toEqual({ project: 'p1', chat: 'chat-0a1b2c3d4e5f' })
    expect(chatOf({ project: 'p1', task: 'ABC-1' })).toBeUndefined()
    expect(chatOf(undefined)).toBeUndefined()
  })
})

describe('namedFilesOf', () => {
  it('takes a list of paths, and nothing else', () => {
    expect(namedFilesOf({ files: ['/a.html'] })).toEqual(['/a.html'])
    for (const body of [null, {}, { files: 'a.html' }, { files: [1] }, { files: Array(51).fill('a.html') }]) expect(namedFilesOf(body)).toBeUndefined()
  })
})
