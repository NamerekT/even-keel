import { describe, expect, it } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { hubPlaceOf, sendOf } from './gitServer.js'
import { machineFolder, NEW_FOLDER } from './machinePicks.js'

const said = { from: 'Example laptop', branch: 'main' }
const address = 'https://forge.example.com/me/app.git'

describe('the hub\'s folder as a folder of projects and a name (BTN-2726)', () => {
  it.each(['/home/dev/projects/app', 'D:\\work\\projects\\app', 'D:\\app', '/app'])('puts the path %s back together', (repo) => {
    const { place, name } = hubPlaceOf(repo)
    expect(name).toBe('app')
    expect(machineFolder(NEW_FOLDER, place, name)).toBe(repo)
  })

  it('offers only a full path where there is no folder around', () => {
    expect(hubPlaceOf('app').place.root).toBeNull()
  })
})

describe('what a connection sends to the git server (BTN-2726)', () => {
  const noRemote = { ...said, state: 'noRemote' as const }

  it('sends nothing where the clone is already there, whatever the server holds', () => {
    expect(sendOf(noRemote, undefined, '', true)).toEqual({})
    expect(sendOf(null, undefined, '', true)).toEqual({})
  })

  it('sends nothing where the project is on the server', () => {
    expect(sendOf({ ...said, state: 'ready', address }, undefined, '', false)).toEqual({})
    expect(sendOf({ state: 'none' }, undefined, '', false)).toEqual({})
  })

  it('sends the branch to an address the folder has', () => {
    expect(sendOf({ ...said, state: 'notPushed', address }, undefined, '', false)).toEqual({ send: true })
  })

  it('sends to a typed address only once it is found empty', () => {
    expect(sendOf(noRemote, 'empty', ` ${address} `, false)).toEqual({ send: true, address })
    for (const checked of [undefined, 'taken', 'denied', 'invalid'] as const) expect(sendOf(noRemote, checked, address, false)).toBeNull()
  })

  it('waits while the server is asked and while the machine cannot be', () => {
    expect(sendOf(null, undefined, '', false)).toBeNull()
    expect(sendOf({ ...said, state: 'unreachable', notice: fail('pool.offline', { name: said.from }).notice }, undefined, '', false)).toBeNull()
  })
})
