import { describe, expect, it } from 'vitest'
import { addFolderCommand, isRootsView, rootsOf, shellPath } from './roots.js'

describe('the folders of projects of a machine', () => {
  it('are the list its report has, or the one folder of an older machine', () => {
    expect(rootsOf({ root: '/home/example/projects', roots: [{ folder: '/home/example/projects' }, { folder: '/mnt/example', missing: true }] }))
      .toEqual([{ folder: '/home/example/projects' }, { folder: '/mnt/example', missing: true }])
    expect(rootsOf({ root: '/home/example/projects' })).toEqual([{ folder: '/home/example/projects' }])
    expect(rootsOf({ root: null })).toEqual([])
    expect(rootsOf(null)).toEqual([])
  })

  it('are read from an event only when every field is of its type', () => {
    expect(isRootsView({ root: '/srv', roots: [{ folder: '/srv' }, { folder: '/mnt', missing: true }] })).toBe(true)
    expect(isRootsView({ root: null, roots: [] })).toBe(true)
    expect(isRootsView({ root: '/var', roots: [{ folder: '/var', real: '/private/var' }] })).toBe(true)
    expect(isRootsView({ root: '/srv', roots: [{ folder: '/srv', real: '' }] })).toBe(false)
    expect(isRootsView({ root: '/srv', roots: [{ folder: '' }] })).toBe(false)
    expect(isRootsView({ root: '/srv', roots: [{ folder: '/srv', missing: false }] })).toBe(false)
    expect(isRootsView({ root: '/srv' })).toBe(false)
    expect(isRootsView(null)).toBe(false)
  })
})

describe('the command that adds a folder', () => {
  it('quotes a Windows path so that its last backslash does not take the quote', () => {
    expect(shellPath('E:\\My projects\\')).toBe('"E:\\My projects"')
    expect(shellPath('E:\\projects')).toBe('"E:\\projects"')
    expect(shellPath('E:\\')).toBe('E:\\')
    expect(shellPath('\\\\server\\share')).toBe('"\\\\server\\share"')
  })

  it('quotes a path of another system only where it needs it', () => {
    expect(shellPath('/srv/projects')).toBe('/srv/projects')
    expect(shellPath("/srv/John's projects")).toBe(`'/srv/John'\\''s projects'`)
  })

  it('runs Even Keel as the machine said', () => {
    expect(addFolderCommand('docker compose exec machine even-keel', '/projects')).toBe('docker compose exec machine even-keel folders add /projects')
  })
})
