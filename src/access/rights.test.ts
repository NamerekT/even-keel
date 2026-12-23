import { describe, expect, it } from 'vitest'
import { NOBODY, ownerRights, permits, ROLE_NAMES, type Action, type Rights, type Role } from './rights.js'

const member = (roles: Record<string, Role>): Rights => ({ person: 'p2', owner: false, roles: new Map(Object.entries(roles)) })

const ACTIONS: Action[] = [
  'self', 'project.view', 'project.work', 'project.stop', 'project.deleteTask', 'project.settings', 'hub.use', 'hub.everything', 'hub.hooks',
  'hub.projects', 'hub.settings', 'hub.accounts', 'hub.machines', 'hub.trackers', 'hub.updates', 'hub.people',
]
const allowed = (rights: Rights, project?: string) => ACTIONS.filter((action) => permits(rights, action, project))

describe('permits (BTN-2299)', () => {
  it.each([
    ['viewer', ['self', 'project.view']],
    ['participant', ['self', 'project.view', 'project.work', 'hub.use']],
    ['lead', ['self', 'project.view', 'project.work', 'project.stop', 'project.deleteTask', 'project.settings', 'hub.use']],
  ] as const)('a %s may do this and nothing more in their project', (role, actions) => {
    expect(allowed(member({ a: role }), 'a')).toEqual(actions)
  })

  it('a role in one project gives nothing in another: what a role gives of the hub is not of a project', () => {
    for (const role of ROLE_NAMES) expect(allowed(member({ a: role }), 'b').filter((action) => action.startsWith('project.'))).toEqual([])
    expect(allowed(member({ a: 'lead', b: 'viewer' }), 'b')).toEqual(['self', 'project.view', 'hub.use'])
  })

  it('with no project known only an owner passes: the request may be about any of them', () => {
    expect(allowed(member({ a: 'lead' }))).toEqual(['self', 'hub.use'])
    expect(allowed(ownerRights('p1'))).toEqual(ACTIONS)
  })

  it('an owner may do everything in every project with no role of their own', () => {
    expect(allowed(ownerRights('p1'), 'a')).toEqual(ACTIONS)
  })

  it('a person with no role keeps their own sign-in only, nobody has nothing', () => {
    expect(allowed(member({}), 'a')).toEqual(['self'])
    expect(allowed(NOBODY, 'a')).toEqual([])
  })
})
