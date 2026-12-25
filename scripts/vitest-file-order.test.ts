import { describe, expect, it } from 'vitest'
import type { TestSpecification, Vitest } from 'vitest/node'
import { SeededFiles, shufflesFiles } from './vitest-file-order.js'

const ROOT = '/repo'
const names = Array.from({ length: 12 }, (_, i) => `src/${i}.test.ts`)

function spec(path: string, isolate = false, root = ROOT): TestSpecification {
  return { moduleId: `${root}/${path}`, project: { config: { isolate } } } as unknown as TestSpecification
}

async function order(files: TestSpecification[], seed = 1, root = ROOT): Promise<string[]> {
  const sorted = await new SeededFiles({ config: { root, sequence: { seed } } } as unknown as Vitest).sort(files)
  return sorted.map(file => file.moduleId.slice(root.length + 1))
}

describe('SeededFiles', () => {
  it('gives a seed one order, whatever order the files were found in and wherever the checkout is', async () => {
    const first = await order(names.map(name => spec(name)))
    expect(first).not.toEqual(names)
    expect(await order(names.toReversed().map(name => spec(name)))).toEqual(first)
    expect(await order(names.map(name => spec(name, false, 'D:/even-keel')), 1, 'D:/even-keel')).toEqual(first)
  })

  it('gives another seed another order', async () => {
    const files = names.map(name => spec(name))
    expect(await order(files, 2)).not.toEqual(await order(files, 1))
  })

  it('keeps the order between the files left when a run names only some of them', async () => {
    const all = await order(names.map(name => spec(name)))
    const some = names.filter((_, i) => i % 3 === 0)
    expect(await order(some.map(name => spec(name)))).toEqual(all.filter(name => some.includes(name)))
  })

  it('runs the isolated files first: one between two shared files ends their worker', async () => {
    const isolated = names.slice(0, 4)
    const sorted = await order(names.map(name => spec(name, isolated.includes(name))))
    expect(sorted.slice(0, 4).toSorted()).toEqual(isolated)
  })
})

describe('shufflesFiles', () => {
  it('is what the flag of the command line asks for', () => {
    expect(shufflesFiles(['run', '--sequence.shuffle.files', '--sequence.seed=3'])).toBe(true)
    expect(shufflesFiles(['run', '--sequence.shuffle.files=true'])).toBe(true)
    expect(shufflesFiles(['run', '--sequence.shuffle.files=false'])).toBe(false)
    expect(shufflesFiles(['run', '--sequence.seed=3'])).toBe(false)
  })
})
