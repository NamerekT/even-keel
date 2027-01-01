import { describe, expect, it } from 'vitest'
import { NoticeError } from '../notice/notice.js'
import { CredentialsRefused } from '../tracker/source.js'
import { BACKLOG, blockedBy, DONE, fakeFetch, issue, PROGRESS, TODO, type Reply } from './fixture.js'
import { connectJira } from './source.js'

const SITE = 'https://example.atlassian.net'
const SETTINGS = { values: { JIRA_URL: SITE, JIRA_EMAIL: 'john.doe@example.com', JIRA_TOKEN: 'example-token' }, projects: { 'project-id': { key: 'ABC' } } }
const MYSELF: Reply = { body: { accountId: 'account-1', displayName: 'John Doe', emailAddress: 'john.doe@example.com' } }
const LINK_TYPES: Reply = { body: { issueLinkTypes: [{ name: 'Blocks' }, { name: 'Relates' }] } }
const PRIORITIES: Reply = { body: { values: ['Highest', 'High', 'Medium', 'Low', 'Lowest'].map((name, index) => ({ id: String(index + 1), name })) } }
const STATUSES: Reply = { body: [{ statuses: [BACKLOG, TODO, PROGRESS] }, { statuses: [TODO, DONE] }] }
const notTerminal = (status: { category: string }) => status.category !== 'Won' && status.category !== 'UnStarted'
const doc = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

async function connect(replies: Reply[]) {
  const fake = fakeFetch([MYSELF, LINK_TYPES, ...replies])
  const lines: string[] = []
  const source = await connectJira(SETTINGS, 1000, fake.fetch, (line) => lines.push(line))
  return { source, ...fake, lines }
}

describe('connectJira', () => {
  it('signs in with Basic e-mail:token on the site', async () => {
    const { calls } = await connect([])
    expect(calls[0]!.url).toBe(`${SITE}/rest/api/3/myself`)
    expect(calls[0]!.headers.get('authorization')).toBe(`Basic ${Buffer.from('john.doe@example.com:example-token').toString('base64')}`)
  })

  it('goes through the gateway of the site’s cloud id when the site refuses a scoped token', async () => {
    const fake = fakeFetch([{ status: 401 }, { body: { cloudId: 'cloud-1' } }, MYSELF, LINK_TYPES, { body: { fields: { summary: 'Title', description: null } } }])
    const source = await connectJira(SETTINGS, 1000, fake.fetch)
    expect(fake.calls[1]!.url).toBe(`${SITE}/_edge/tenant_info`)
    expect(fake.calls[2]!.url).toBe('https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/myself')
    expect(await source.brief!('ABC-1')).toEqual({ title: 'Title', description: '' })
    expect(fake.calls[4]!.url).toContain('https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/issue/ABC-1')
  })

  it('refuses credentials both ways refuse, and a site without a Blocks link type', async () => {
    await expect(connectJira(SETTINGS, 1000, fakeFetch([{ status: 401 }, { body: { cloudId: 'cloud-1' } }, { status: 401 }]).fetch)).rejects.toBeInstanceOf(CredentialsRefused)
    const renamed = connectJira(SETTINGS, 1000, fakeFetch([MYSELF, { body: { issueLinkTypes: [{ name: 'Depends' }] } }]).fetch)
    await expect(renamed).rejects.toBeInstanceOf(NoticeError)
    await expect(connectJira(SETTINGS, 1000, fakeFetch([MYSELF, { body: { issueLinkTypes: [{ name: 'Depends' }] } }]).fetch)).rejects.toThrow('it has: Depends')
  })
})

describe('Jira task source', () => {
  it('resolves search statuses without untranslated names against the project catalog', async () => {
    const backlog = { id: BACKLOG.id, name: 'Бэклог', statusCategory: { key: 'new' } }
    const todo = { id: TODO.id, name: 'К выполнению', statusCategory: { key: 'new' } }
    const { source, calls, remaining } = await connect([
      { body: [{ statuses: [{ ...backlog, untranslatedName: 'Backlog' }, { ...todo, untranslatedName: 'To Do' }] }] },
      { body: { issues: [issue('ABC-1', { status: todo, fixVersions: [{ id: '20', name: 'v1' }] })] } },
      { body: { issues: [issue('ABC-2', { status: backlog })] } },
      PRIORITIES,
    ])
    const result = await source.chainTasks('project-id', notTerminal)
    expect(calls[3]!.body).toMatchObject({ jql: 'project = "ABC" AND status in (10001) ORDER BY key' })
    expect(result.tasks.map((task) => task.status)).toEqual([{ name: 'К выполнению', category: 'ToDo' }, { name: 'Бэклог', category: 'UnStarted' }])
    expect(result.statuses).toEqual(['Бэклог', 'К выполнению'])
    expect(remaining()).toBe(0)
  })

  it('resolves bulk issue statuses and reloads the catalog on the next call', async () => {
    const raw = () => issue('ABC-1', { status: { id: BACKLOG.id, name: 'Бэклог', statusCategory: { key: 'new' } } })
    const { source, remaining } = await connect([
      { body: { issues: [raw()] } }, PRIORITIES,
      { body: [{ statuses: [{ ...BACKLOG, name: 'Бэклог', untranslatedName: 'Backlog' }] }] },
      { body: { issues: [raw()] } },
      { body: [{ statuses: [{ ...BACKLOG, name: 'Бэклог', untranslatedName: 'Ready' }] }] },
    ])
    expect((await source.tasks(['ABC-1']))[0]!.status).toEqual({ name: 'Бэклог', category: 'UnStarted' })
    expect((await source.tasks(['ABC-1']))[0]!.status.category).toBe('ToDo')
    expect(remaining()).toBe(0)
  })

  it('readies a localized backlog using the catalog when the issue omits untranslatedName', async () => {
    const backlog = { id: BACKLOG.id, name: 'Бэклог', statusCategory: { key: 'new' } }
    const todo = { id: TODO.id, name: 'К выполнению', statusCategory: { key: 'new' } }
    const { source, calls } = await connect([
      { body: { fields: { status: backlog } } },
      { body: [{ statuses: [{ ...backlog, untranslatedName: 'Backlog' }, { ...todo, untranslatedName: 'To Do' }] }] },
      { body: { transitions: [{ id: '10', name: 'Бэклог', to: { ...backlog } }, { id: '11', name: 'К выполнению', to: todo }] } },
      { status: 204 },
    ])
    expect(await source.ready!('ABC-1')).toEqual({ name: 'К выполнению', category: 'ToDo' })
    expect(calls.at(-1)!.body).toEqual({ transition: { id: '11' } })
  })

  it('resolves card and linked statuses by project and keeps the localized names', async () => {
    const raw = () => ({ id: BACKLOG.id, name: 'Бэклог', statusCategory: { key: 'new' } })
    const { source, calls, remaining } = await connect([
      { body: issue('ABC-1', { status: raw(), parent: { key: 'ABC-2', fields: { summary: 'Parent', status: raw() } }, issuelinks: [
        { type: { name: 'Blocks' }, inwardIssue: { key: 'XYZ-1', fields: { summary: 'Blocker', status: raw() } } },
      ] }) },
      { body: { comments: [], total: 0 } },
      { body: [{ statuses: [{ ...BACKLOG, untranslatedName: 'Backlog' }] }] },
      { body: [{ statuses: [{ ...BACKLOG, untranslatedName: 'Ready' }] }] },
      PRIORITIES,
    ])
    const card = await source.card!('ABC-1')
    expect(card.status).toEqual({ name: 'Бэклог', category: 'UnStarted' })
    expect(card.parent!.status.category).toBe('UnStarted')
    expect(card.blockedBy[0]!.status).toEqual({ name: 'Бэклог', category: 'ToDo' })
    expect(calls.slice(4, 6).map((call) => call.url)).toEqual([`${SITE}/rest/api/3/project/ABC/statuses`, `${SITE}/rest/api/3/project/XYZ/statuses`])
    expect(remaining()).toBe(0)
  })

  it('lists an epic’s children on its card by a search, and asks none for a leaf (BTN-1152)', async () => {
    const child = (key: string, fields: Partial<ReturnType<typeof issue>['fields']>) => issue(key, { parent: { key: 'ABC-4', fields: { summary: 'Epic', status: TODO } }, ...fields })
    const { source, calls, remaining } = await connect([
      { body: issue('ABC-4', { issuetype: { hierarchyLevel: 1 } }) },
      { body: { comments: [], total: 0 } },
      { body: { issues: [child('ABC-5', { status: DONE }), child('ABC-6', { fixVersions: [{ id: '20', name: 'v1.0' }] })] } },
      PRIORITIES,
    ])
    expect((await source.card!('ABC-4')).subtasks).toEqual([
      { id: 'ABC-5', title: 'Issue ABC-5', status: { name: 'Done', category: 'Won' }, milestone: null },
      { id: 'ABC-6', title: 'Issue ABC-6', status: { name: 'To Do', category: 'ToDo' }, milestone: 'v1.0' },
    ])
    expect(calls[4]!.body).toMatchObject({ jql: 'parent = ABC-4 ORDER BY key' })
    expect(remaining()).toBe(0)
    const leaf = await connect([{ body: issue('ABC-1') }, { body: { comments: [], total: 0 } }, PRIORITIES])
    expect((await leaf.source.card!('ABC-1')).subtasks).toEqual([])
    expect(leaf.remaining()).toBe(0)
  })

  it('reads the open issues by status id, the closed ones of their versions and the children of epics', async () => {
    const epic = issue('ABC-4', { issuetype: { hierarchyLevel: 1 } })
    const { source, calls, remaining } = await connect([
      STATUSES,
      { body: { issues: [issue('ABC-1', { issuelinks: [blockedBy('ABC-2')], fixVersions: [{ id: '20', name: 'v1.0', releaseDate: '2026-11-01' }] })], nextPageToken: 'next' } },
      { body: { issues: [epic] } },
      { body: { issues: [issue('ABC-2', { status: DONE, fixVersions: [{ id: '20', name: 'v1.0' }] })] } },
      PRIORITIES,
      { body: { issues: [issue('ABC-5', { parent: { key: 'ABC-4', fields: { summary: 'Epic', status: TODO } } }), issue('ABC-6', { parent: { key: 'ABC-4', fields: { summary: 'Epic', status: TODO } } })] } },
    ])
    const result = await source.chainTasks('project-id', notTerminal)
    expect(result.statuses).toEqual(['Backlog', 'To Do', 'In Progress', 'Done'])
    expect(result.tasks.map((task) => [task.id, task.status.category, task.subtasks])).toEqual([['ABC-1', 'ToDo', 0], ['ABC-4', 'ToDo', 2], ['ABC-2', 'Won', 0]])
    expect(result.tasks[0]!.blockedBy).toEqual(['ABC-2'])
    expect(calls[3]).toMatchObject({ method: 'POST', url: `${SITE}/rest/api/3/search/jql` })
    expect(calls[3]!.body).toMatchObject({ jql: 'project = "ABC" AND status in (10001, 3) ORDER BY key' })
    expect(calls[4]!.body).toMatchObject({ nextPageToken: 'next' })
    expect(calls[5]!.body).toMatchObject({ jql: 'project = "ABC" AND status in (10000, 10002) AND fixVersion in (20) ORDER BY key' })
    expect(calls[7]!.body).toMatchObject({ jql: 'parent in (ABC-4)', fields: ['parent'] })
    expect(remaining()).toBe(0)
  })

  it('reads tasks by id in bulk, leaving out the ones Jira no longer has', async () => {
    const { source, calls } = await connect([{ body: { issues: [issue('ABC-1')], issueErrors: [{ errorMessages: ['ABC-9 is gone'] }] } }, PRIORITIES])
    expect((await source.tasks(['ABC-1', 'ABC-9', 'not an id'])).map((task) => task.id)).toEqual(['ABC-1'])
    expect(calls[2]!.body).toMatchObject({ issueIdsOrKeys: ['ABC-1', 'ABC-9'] })
  })

  it('searches the summaries by JQL, with descriptions the descriptions too, and a named key by bulkfetch (BTN-2096)', async () => {
    const { source, calls, remaining } = await connect([
      { body: { issues: [issue('ABC-3', { summary: 'Fix "login"' })] } },
      PRIORITIES,
      { body: { issues: [issue('ABC-3', { summary: 'Fix login', description: null }), issue('ABC-5', { description: doc('The login form hangs') })] } },
      { body: { issues: [issue('ABC-5', { description: doc('The login form hangs') })] } },
    ])
    const titles = await source.search!('project-id', 'fix "login', 20)
    expect(titles.map((task) => [task.id, 'description' in task])).toEqual([['ABC-3', false]])
    expect(calls[2]!.body).toMatchObject({ jql: 'project = "ABC" AND summary ~ "fix  login" ORDER BY updated DESC', maxResults: 20 })
    expect(calls[2]!.body!.fields).not.toContain('description')
    const found = await source.search!('project-id', 'abc-5', 20, true)
    expect(calls[4]!.body).toMatchObject({ jql: 'project = "ABC" AND (summary ~ "abc-5" OR description ~ "abc-5") ORDER BY updated DESC' })
    expect(calls[4]!.body!.fields).toContain('description')
    expect(calls[5]!.body).toMatchObject({ issueIdsOrKeys: ['ABC-5'] })
    expect(found.map((task) => [task.id, task.description])).toEqual([
      ['ABC-5', 'The login form hangs'],
      ['ABC-3', ''],
    ])
    expect(remaining()).toBe(0)
  })

  it('among given tasks asks for a whole page of the tasks not Done (BTN-2348)', async () => {
    const { source, calls } = await connect([{ body: { issues: [] } }, PRIORITIES])
    await source.search!('project-id', 'login', 20, false, ['ABC-3'])
    expect(calls[2]!.body).toMatchObject({ jql: 'project = "ABC" AND summary ~ "login" AND statusCategory != Done ORDER BY updated DESC', maxResults: 100 })
  })

  it('passes both validator messages and field errors through a refused Done transition, then retries', async () => {
    const before = { body: { fields: { status: PROGRESS } } }
    const transitions = { body: { transitions: [{ id: '31', name: 'Finish', to: DONE }] } }
    const { source } = await connect([
      before, transitions, { status: 400, body: { errorMessages: ['Due date required'], errors: { duedate: 'Set a due date' } } },
      before, transitions, { status: 204 },
    ])
    await expect(source.complete!('ABC-1')).rejects.toThrow('jira: HTTP 400: Due date required; duedate: Set a due date')
    expect(await source.complete!('ABC-1')).toBe(true)
  })

  it('keeps a validator message that names no field apart from field errors (BTN-1166)', async () => {
    const before = { body: { fields: { status: PROGRESS } } }
    const transitions = { body: { transitions: [{ id: '31', name: 'Finish', to: DONE }] } }
    const { source } = await connect([before, transitions, { status: 400, body: { errorMessages: ['Нужен срок'], errors: {} } }])
    await expect(source.complete!('ABC-1')).rejects.toMatchObject({ status: 400, fields: [], messages: ['Нужен срок'] })
  })

  it('closes through the first transition to a Done status, and says why when there is none', async () => {
    const { source, calls, lines } = await connect([
      { body: { fields: { status: PROGRESS } } },
      { body: { transitions: [{ id: '11', name: 'Back', to: TODO }, { id: '31', name: 'Finish', to: DONE }, { id: '41', name: 'Reject', to: { ...DONE, name: 'Rejected' } }] } },
      { status: 204 },
      { body: { fields: { status: DONE } } },
      { body: { fields: { status: PROGRESS } } },
      { body: { transitions: [{ id: '11', name: 'Back', to: TODO }] } },
    ])
    expect(await source.complete!('ABC-1')).toBe(true)
    expect(calls[4]).toMatchObject({ method: 'POST', url: `${SITE}/rest/api/3/issue/ABC-1/transitions`, body: { transition: { id: '31' } } })
    expect(await source.complete!('ABC-1')).toBe(false)
    expect(await source.complete!('ABC-1')).toBe(false)
    expect(lines).toEqual(['jira: ABC-1 is not closed: its workflow has no transition from In Progress to a status of the Done category'])
  })

  it('closes through the transition to the done status of the name picked, and through no other', async () => {
    const shipped = { ...DONE, id: '10009', name: 'Shipped' }
    const transitions = { body: { transitions: [{ id: '31', name: 'Finish', to: DONE }, { id: '32', name: 'Ship', to: shipped }, { id: '11', name: 'Back', to: TODO }] } }
    const before = { body: { fields: { status: PROGRESS } } }
    const { source, calls } = await connect([before, transitions, { status: 204 }, before, transitions, before, transitions, { body: { fields: { status: DONE } } }])
    expect(await source.complete!('ABC-1', 'shipped')).toBe(true)
    expect(calls[4]).toMatchObject({ method: 'POST', body: { transition: { id: '32' } } })
    await expect(source.complete!('ABC-1', 'Released')).rejects.toThrow('jira: ABC-1 has no transition from In Progress to "Released" of the Done category')
    await expect(source.complete!('ABC-1', 'To Do')).rejects.toThrow('jira: ABC-1 has no transition from In Progress to "To Do" of the Done category')
    expect(await source.complete!('ABC-1', 'Shipped')).toBe(false)
  })

  it('moves an issue through the transition into the status of the name, and gives null with a line where there is none', async () => {
    const { source, calls, lines } = await connect([
      { body: { fields: { status: TODO } } },
      { body: { transitions: [{ id: '21', name: 'Start', to: PROGRESS }, { id: '31', name: 'Finish', to: DONE }] } },
      { status: 204 },
      { body: { fields: { status: TODO } } },
      { body: { transitions: [{ id: '31', name: 'Finish', to: DONE }] } },
    ])
    expect(await source.moveTo!('ABC-1', 'in progress')).toEqual({ name: 'In Progress', category: 'Active' })
    expect(calls[4]).toMatchObject({ method: 'POST', url: `${SITE}/rest/api/3/issue/ABC-1/transitions`, body: { transition: { id: '21' } } })
    expect(await source.moveTo!('ABC-1', 'In Progress')).toBeNull()
    expect(lines).toEqual(['jira: ABC-1 stays in To Do: its workflow has no transition from it to "In Progress"'])
  })

  it('reads every status of the site with its category, a name once', async () => {
    const { source, calls } = await connect([{ body: [BACKLOG, TODO, PROGRESS, { ...TODO, id: '20001' }, DONE] }])
    expect(await source.statuses!()).toEqual([
      { name: BACKLOG.name, category: 'UnStarted' },
      { name: TODO.name, category: 'ToDo' },
      { name: PROGRESS.name, category: 'Active' },
      { name: DONE.name, category: 'Won' },
    ])
    expect(calls[2]!.url).toBe(`${SITE}/rest/api/3/status`)
  })

  it('moves a backlog issue to the first ready status and leaves a ready one alone', async () => {
    const { source, calls } = await connect([
      { body: { fields: { status: BACKLOG } } },
      { body: { transitions: [{ id: '21', name: 'Start', to: PROGRESS }, { id: '11', name: 'Ready', to: TODO }] } },
      { status: 204 },
      { body: { fields: { status: TODO } } },
    ])
    expect(await source.ready!('ABC-1')).toEqual({ name: 'To Do', category: 'ToDo' })
    expect(calls[4]!.body).toEqual({ transition: { id: '11' } })
    expect(await source.ready!('ABC-1')).toBeNull()
  })

  it('moves a ready or started issue back to the first backlog status and leaves a backlog one alone', async () => {
    const { source, calls } = await connect([
      { body: { fields: { status: PROGRESS } } },
      { body: { transitions: [{ id: '11', name: 'Ready', to: TODO }, { id: '31', name: 'Park', to: BACKLOG }] } },
      { status: 204 },
      { body: { fields: { status: BACKLOG } } },
    ])
    expect(await source.unready!('ABC-1')).toEqual({ name: 'Backlog', category: 'UnStarted' })
    expect(calls[4]!.body).toEqual({ transition: { id: '31' } })
    expect(await source.unready!('ABC-1')).toBeNull()
  })

  it('leaves an issue alone when its workflow has no backlog status: the board keeps the backlog by label', async () => {
    const { source, calls } = await connect([
      { body: { fields: { status: TODO } } },
      { body: { transitions: [{ id: '21', name: 'Start', to: PROGRESS }] } },
    ])
    expect(await source.unready!('ABC-1')).toBeNull()
    expect(calls).toHaveLength(4)
  })

  it('posts a comment as ADF and reads the later ones as Markdown with their files', async () => {
    const media = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }, { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'm', alt: 'log.txt' } }] }] }
    const { source, calls } = await connect([
      { body: { id: '100' } },
      { body: { comments: [{ id: '100', created: '2026-10-01T00:00:00.000+0000', body: doc('Question') }, { id: '101', created: '2026-10-01T00:01:00.000+0000', body: media }], total: 2 } },
      { body: { fields: { attachment: [{ id: '500', filename: 'log.txt', mimeType: 'text/plain', size: 10 }] } } },
    ])
    expect(await source.comment!('ABC-1', '**Which?**')).toBe('100')
    expect(calls[2]!.body).toEqual({ body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Which?', marks: [{ type: 'strong' }] }] }] } })
    expect(await source.commentsAfter!('ABC-1', '100')).toEqual([{ id: '101', body: '1\n\n(attachment: log.txt)', files: [{ name: 'log.txt', file: '500' }] }])
  })

  it('posts a comment Jira refuses with its table once more, the table as lines of text', async () => {
    const { source, calls } = await connect([{ status: 400, body: { errors: { comment: 'CONTENT_LIMIT_EXCEEDED' } } }, { body: { id: '100' } }])
    expect(await source.comment!('ABC-1', '| A |\n| --- |\n| 1 |')).toBe('100')
    expect(calls[2]!.body).toMatchObject({ body: { content: [{ type: 'table' }] } })
    expect(calls[3]!.body).toMatchObject({ body: { content: [{ type: 'paragraph' }] } })
  })

  it('does not repeat a refused comment that has no table', async () => {
    const { source, calls } = await connect([{ status: 400, body: { errors: { comment: 'CONTENT_LIMIT_EXCEEDED' } } }])
    await expect(source.comment!('ABC-1', 'plain')).rejects.toThrow('CONTENT_LIMIT_EXCEEDED')
    expect(calls).toHaveLength(3)
  })

  it('creates a task of the project’s Task type with the priority and the version of the given task, and readies it', async () => {
    const { source, calls } = await connect([
      { body: { issueTypes: [{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Sub-task', subtask: true, hierarchyLevel: -1 }, { id: '3', name: 'Task', hierarchyLevel: 0 }] } },
      PRIORITIES,
      { body: { fields: { fixVersions: [{ id: '21', name: 'v1.1', releaseDate: '2026-12-01' }, { id: '20', name: 'v1.0', releaseDate: '2026-11-01' }] } } },
      { body: { key: 'ABC-10' } },
      { body: { fields: { status: TODO } } },
    ])
    expect(await source.create!({ project: 'project-id', title: 'Fix main', description: 'Red', priority: 'high', milestoneOf: 'ABC-1' })).toBe('ABC-10')
    expect(calls[5]!.body).toEqual({
      fields: { project: { key: 'ABC' }, issuetype: { id: '3' }, summary: 'Fix main', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Red' }] }] }, priority: { id: '2' }, fixVersions: [{ id: '20' }] },
    })
  })

  it.each([
    { field: 'issueTypes', taskName: 'Задача', untranslatedName: 'Task', expected: '3' },
    { field: 'values', taskName: 'Task', untranslatedName: undefined, expected: '3' },
    { field: 'values', taskName: 'Task', untranslatedName: null, expected: '3' },
    { field: 'issueTypes', taskName: 'Task', untranslatedName: 'Custom', expected: '2' },
  ])('creates the standard type $expected from $field using its untranslated name', async ({ field, taskName, untranslatedName, expected }) => {
    const { source, calls } = await connect([
      { body: { [field]: [
        { id: 'epic', name: 'Эпик', untranslatedName: 'Epic', hierarchyLevel: 1 },
        { id: 'subtask', name: 'Подзадача', hierarchyLevel: 0, subtask: true },
        { id: 'unknown', name: 'Unknown' },
        { id: '2', name: 'История', untranslatedName: 'Story', hierarchyLevel: 0 },
        { id: '3', name: taskName, untranslatedName, hierarchyLevel: 0 },
      ] } },
      PRIORITIES,
      { body: { key: 'ABC-10' } },
      { body: { fields: { status: TODO } } },
    ])
    expect(await source.create!({ project: 'project-id', title: 'Fix CI', description: 'Red', priority: 'none', milestoneOf: null })).toBe('ABC-10')
    expect(calls[4]!.body).toMatchObject({ fields: { issuetype: { id: expected } } })
  })

  it('refuses creation when no standard issue type is available', async () => {
    const { source, calls } = await connect([
      { body: { issueTypes: [
        { id: '1', name: 'Эпик', hierarchyLevel: 1 },
        { id: '2', name: 'Подзадача', subtask: true, hierarchyLevel: -1 },
        { id: '3', name: 'Unknown' },
      ] } },
    ])
    await expect(source.create!({ project: 'project-id', title: 'Fix CI', description: '', priority: 'none', milestoneOf: null })).rejects.toThrow('no issue type')
    expect(calls).toHaveLength(3)
  })

  it('fills, offers and moves versions', async () => {
    const { source, calls } = await connect([
      { body: { fields: { fixVersions: [] } } },
      { body: { fields: { fixVersions: [{ id: '20', name: 'v1.0' }] } } },
      { status: 204 },
      { body: { fields: { fixVersions: [{ id: '19', name: 'v0.9', released: true }] } } },
      { body: [{ id: '19', name: 'v0.9', released: true }, { id: '20', name: 'v1.0', releaseDate: '2026-11-01' }, { id: '18', name: 'old', archived: true }] },
      { status: 204 },
    ])
    expect(await source.setMilestone!('ABC-1', 'ABC-2')).toBe(true)
    expect(calls[4]).toMatchObject({ method: 'PUT', body: { fields: { fixVersions: [{ id: '20' }] } } })
    expect(await source.setMilestone!('ABC-1', 'XYZ-2')).toBe(false)
    expect(await source.milestones!('ABC-1')).toEqual({
      current: '19',
      choices: [{ id: '20', label: 'v1.0', targetDate: Date.parse('2026-11-01') }, { id: '19', label: 'v0.9', targetDate: null }],
    })
    await source.moveMilestone!('ABC-1', null)
    expect(calls[7]!.body).toEqual({ fields: { fixVersions: [] } })
  })

  it('offers the project’s statuses, labels across pages and open versions', async () => {
    const { source } = await connect([
      STATUSES,
      { body: { values: ['ui'], isLast: false } },
      { body: { values: ['Question'], isLast: true } },
      { body: [{ id: '20', name: 'v1.0' }, { id: '19', name: 'v0.9', released: true }] },
      { body: [{ id: '30', name: 'UI' }, { id: '31', name: 'Server' }] },
    ])
    expect(await source.vocabulary!('project-id')).toEqual({
      statuses: [{ name: 'Backlog', category: 'UnStarted' }, { name: 'To Do', category: 'ToDo' }, { name: 'In Progress', category: 'Active' }, { name: 'Done', category: 'Won' }],
      labels: ['ui', 'Question'],
      milestones: ['v1.0'],
      components: ['UI', 'Server'],
    })
  })

  it('uploads each file as a multipart form with the no-check header (BTN-895)', async () => {
    const { source, calls, remaining } = await connect([{ body: [{ id: 'a-1' }] }, { body: [{ id: 'a-2' }] }])
    await source.editor!.files!.attach('ABC-1', [
      { name: 'shot.png', type: 'image/png', bytes: new Uint8Array([1, 2]) },
      { name: 'notes.txt', type: 'text/plain', bytes: new Uint8Array([3]) },
    ])
    const uploads = calls.slice(2)
    expect(uploads.map((call) => [call.method, call.url])).toEqual([
      ['POST', `${SITE}/rest/api/3/issue/ABC-1/attachments`],
      ['POST', `${SITE}/rest/api/3/issue/ABC-1/attachments`],
    ])
    expect(uploads[0]!.headers.get('x-atlassian-token')).toBe('no-check')
    expect(uploads[0]!.headers.get('content-type')).toBeNull()
    const file = uploads[0]!.form!.get('file') as File
    expect([file.name, file.type, file.size]).toEqual(['shot.png', 'image/png', 2])
    expect(remaining()).toBe(0)
  })

  it('lists the tasks of a version with their newest comment', async () => {
    const { source, calls } = await connect([
      { body: [{ id: '20', name: 'v1.0' }] },
      { body: { issues: [issue('ABC-1', { status: DONE })] } },
      PRIORITIES,
      { body: { comments: [{ id: '9', created: '2026-10-01T00:00:00.000+0000', body: doc('Closing note') }], total: 3 } },
      { body: [{ id: '20', name: 'v1.0' }] },
    ])
    expect(await source.milestoneTasks!('project-id', 'v1.0')).toMatchObject([{ id: 'ABC-1', lastComment: 'Closing note' }])
    expect(calls[5]!.url).toContain('orderBy=-created&startAt=0&maxResults=1')
    expect(await source.milestoneTasks!('project-id', 'v9')).toEqual([])
  })

  it('serves only a file of the issue', async () => {
    const { source, calls } = await connect([
      { body: { fields: { attachment: [{ id: '500', filename: 'log.txt', mimeType: 'text/plain', size: 5 }] } } },
      { body: 'hello' },
      { body: { fields: { attachment: [] } } },
    ])
    const file = await source.file!('ABC-1', '500')
    expect(file).toMatchObject({ type: 'text/plain', size: 5 })
    expect(calls[3]!.url).toBe(`${SITE}/rest/api/3/attachment/content/500?redirect=false`)
    expect(await source.file!('ABC-1', '501')).toBeNull()
    expect(await source.file!('ABC-1', '../x')).toBeNull()
  })

  it('writes a worklog in whole minutes, started when the work began, signed in ADF', async () => {
    const { source, calls } = await connect([{ status: 201, body: { id: '9' } }])
    expect(await source.logTime!('ABC-1', { hours: 0.29, at: '2026-11-01T10:30:00.000Z', summary: 'Tally' })).toBe(true)
    expect(calls[2]).toMatchObject({
      method: 'POST',
      url: `${SITE}/rest/api/3/issue/ABC-1/worklog?notifyUsers=false`,
      body: { timeSpentSeconds: 1020, started: '2026-11-01T10:13:00.000+0000', comment: doc('Tally') },
    })
  })

  it('takes a worklog refused for the right or for time tracking off as no report needed, and throws on any other', async () => {
    const { source } = await connect([
      { status: 403, body: { errorMessages: ['You do not have the permission to associate a worklog to this issue.'] } },
      { status: 400, body: { errorMessages: ['Time Tracking is disabled.'] } },
      // The live answer of Jira Cloud without "Work on issues" (EKR-91): a 400, in the account's language, no field named.
      { status: 400, body: { errorMessages: ['John Doe, у вас нет прав для ассоциации журнала работ с этой задачей.', 'Журнал работ не должен быть пуст.'], errors: {} } },
      { status: 400, body: { errors: { timeLogged: 'Invalid time duration entered.' } } },
      { status: 400, body: { errorMessages: ['Something else.'], errors: { started: 'Неверный формат даты.' } } },
      { status: 500, body: { errorMessages: ['Internal error.'] } },
    ])
    const entry = { hours: 1, at: '2026-11-01T10:00:00.000Z', summary: 'Tally' }
    expect(await source.logTime!('ABC-1', entry)).toBe(false)
    expect(await source.logTime!('ABC-1', entry)).toBe(false)
    expect(await source.logTime!('ABC-1', entry)).toBe(false)
    await expect(source.logTime!('ABC-1', entry)).rejects.toThrow('Invalid time duration')
    await expect(source.logTime!('ABC-1', entry)).rejects.toThrow('Неверный формат даты')
    await expect(source.logTime!('ABC-1', entry)).rejects.toThrow('HTTP 500')
  })
})
