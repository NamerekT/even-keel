import { describe, expect, it } from 'vitest'
import { excludedEndToEnd, poolOf } from './vitest-scope.js'

const ALL = ['src/e2e/**', 'src/e2e-cli/**', 'src/e2e-trackers/**']

describe('excludedEndToEnd', () => {
  it('leaves every end-to-end folder out of a bare run', () => {
    expect(excludedEndToEnd(['run'], 'test')).toEqual(ALL)
    expect(excludedEndToEnd(['run', 'src/chain/', '--shard=1/3'], 'test')).toEqual(ALL)
  })

  it('keeps a folder the run names, in any spelling of the path', () => {
    expect(excludedEndToEnd(['run', 'src/e2e/'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e/ci-fix'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e'], 'test')).toEqual(['src/e2e-cli/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src\\e2e-cli\\opencode.test.ts'], 'test')).toEqual(['src/e2e/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'D:/repo/src/e2e-trackers/'], 'test')).toEqual(['src/e2e/**', 'src/e2e-cli/**'])
  })

  it('does not take a neighbour folder for a named one', () => {
    expect(excludedEndToEnd(['run', 'src/e2e-cli/'], 'test')).toEqual(['src/e2e/**', 'src/e2e-trackers/**'])
    expect(excludedEndToEnd(['run', 'src/e2e-fixtures.ts'], 'test')).toEqual(ALL)
  })

  it('keeps everything under the mode all', () => {
    expect(excludedEndToEnd(['run', '--mode', 'all'], 'all')).toEqual([])
  })
})

describe('poolOf', () => {
  it('runs the unit suite on threads on Windows outside CI', () => {
    expect(poolOf(['run'], 'test', 'win32', undefined)).toBe('threads')
    expect(poolOf(['run', 'src/chain/'], 'test', 'win32', '')).toBe('threads')
  })

  it('keeps the default forks for a run that reaches an end-to-end folder', () => {
    expect(poolOf(['run', 'src/e2e/'], 'test', 'win32', undefined)).toBeUndefined()
    expect(poolOf(['run', 'src/e2e-cli/opencode.test.ts'], 'test', 'win32', undefined)).toBeUndefined()
    expect(poolOf(['run'], 'all', 'win32', undefined)).toBeUndefined()
  })

  it('keeps the default forks on CI and on other systems', () => {
    expect(poolOf(['run'], 'test', 'win32', 'true')).toBeUndefined()
    expect(poolOf(['run'], 'test', 'linux', undefined)).toBeUndefined()
    expect(poolOf(['run'], 'test', 'darwin', undefined)).toBeUndefined()
  })
})
