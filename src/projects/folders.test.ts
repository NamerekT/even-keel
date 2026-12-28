import { describe, expect, it } from 'vitest'
import { applyMove, entriesOf, folderedProjects, idsOf, keptFolders, railOrder, type ProjectFolder } from './folders.js'

const shop: ProjectFolder = { id: 'shop', name: 'Shop', projects: ['B', 'C'] }

describe('keptFolders', () => {
  it('drops the members that are gone and dissolves a folder left with one', () => {
    expect(keptFolders([shop], ['A', 'B'])).toEqual([])
    expect(keptFolders([{ ...shop, projects: ['B', 'GONE', 'C'] }], ['A', 'B', 'C'])).toEqual([shop])
  })

  it('takes a project into one folder alone, and lists the members as the order has them', () => {
    const two: ProjectFolder = { id: 'two', name: null, projects: ['C', 'A', 'D'] }
    expect(keptFolders([shop, two], ['A', 'B', 'C', 'D'])).toEqual([shop, { ...two, projects: ['A', 'D'] }])
    expect(keptFolders([{ ...shop, projects: ['B', 'C', 'B'] }], ['C', 'B'])).toEqual([{ ...shop, projects: ['C', 'B'] }])
  })
})

describe('railOrder', () => {
  it('stands a folder’s projects together at the place of its first one', () => {
    expect(railOrder(['B', 'A', 'C'], [shop], ['A', 'B', 'C', 'D'])).toEqual(['B', 'C', 'A', 'D'])
  })

  it('is the saved order without folders', () => {
    expect(railOrder(['B', 'A'], [], ['A', 'B'])).toEqual(['B', 'A'])
  })

  it('goes to the state with the folders that stand, and with none of them left out', () => {
    expect(folderedProjects([], [shop], ['A', 'B', 'C'])).toEqual({ projects: ['A', 'B', 'C'], folders: [shop] })
    expect(folderedProjects([], [shop], ['A', 'B'])).toEqual({ projects: ['A', 'B'] })
  })
})

describe('the entries of a list', () => {
  const entries = () => entriesOf(['A', 'B', 'C', 'D'], [shop])

  it('hold a folder in one place', () => {
    expect(entries()).toEqual(['A', shop, 'D'])
    expect(idsOf(entries())).toEqual(['A', 'B', 'C', 'D'])
  })

  it('move a folder whole', () => {
    expect(applyMove(entries(), { kind: 'entry', from: 1, to: 2 }, 'new')).toEqual(['A', 'D', shop])
  })

  it('make a folder of two projects where the second one stood', () => {
    expect(applyMove(entries(), { kind: 'into', project: 'A', target: 2 }, 'new')).toEqual([shop, { id: 'new', name: null, projects: ['D', 'A'] }])
  })

  it('put a project at the end of the folder it is dropped on', () => {
    expect(applyMove(entries(), { kind: 'into', project: 'D', target: 1 }, 'new')).toEqual(['A', { ...shop, projects: ['B', 'C', 'D'] }])
  })

  it('take in a project that stood in none of the places, as a quiet one', () => {
    expect(applyMove(entries(), { kind: 'into', project: 'Q', target: 0 }, 'new')[0]).toEqual({ id: 'new', name: null, projects: ['A', 'Q'] })
  })

  it('leave the folder with one project in its place once another is taken out', () => {
    expect(applyMove(entries(), { kind: 'out', project: 'C', to: 0 }, 'new')).toEqual(['C', 'A', 'B', 'D'])
    expect(applyMove(entries(), { kind: 'into', project: 'B', target: 2 }, 'new')).toEqual(['A', 'C', { id: 'new', name: null, projects: ['D', 'B'] }])
  })

  it('keep the folder of three after one is taken out', () => {
    const three = entriesOf(['A', 'B', 'C', 'D'], [{ ...shop, projects: ['B', 'C', 'D'] }])
    expect(applyMove(three, { kind: 'out', project: 'C', to: 2 }, 'new')).toEqual(['A', { ...shop, projects: ['B', 'D'] }, 'C'])
  })

  it('move a project from one folder into another', () => {
    const two = entriesOf(['A', 'B', 'C', 'D', 'E'], [shop, { id: 'own', name: null, projects: ['D', 'E'] }])
    expect(applyMove(two, { kind: 'into', project: 'B', target: 2 }, 'new')).toEqual(['A', 'C', { id: 'own', name: null, projects: ['D', 'E', 'B'] }])
  })

  it('change the order inside a folder', () => {
    expect(applyMove(entries(), { kind: 'inside', folder: 'shop', from: 1, to: 0 }, 'new')).toEqual(['A', { ...shop, projects: ['C', 'B'] }, 'D'])
  })

  it('rename a folder, an empty name being none', () => {
    expect(applyMove(entries(), { kind: 'name', folder: 'shop', name: null }, 'new')[1]).toEqual({ ...shop, name: null })
  })
})
