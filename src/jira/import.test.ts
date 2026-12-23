import { describe, expect, it } from 'vitest'
import { copiedEntry } from '../builtin/import-return.js'
import { journalEntry } from '../tracker/export.js'
import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { adfToMarkdown, markdownToAdf, type AdfNode } from './adf.js'
import { JiraHttpError } from './api.js'
import { BACKLOG, DONE, issue, ref, TODO } from './fixture.js'
import type { JiraComment, JiraHistory } from './model.js'
import { connectJira } from './source.js'

const SITE = 'https://example.atlassian.net'
const VALUES = { JIRA_URL: SITE, JIRA_EMAIL: 'john.doe@example.com', JIRA_TOKEN: 'example-token' }
const BOT = { accountId: 'a-bot', displayName: 'Example Bot' }
const LEAD = { accountId: 'a-lead', displayName: 'Jane Roe' }
const JOHN = { accountId: 'a-john', displayName: 'John Doe' }
const PERSON = { kind: 'person', name: 'John Doe' }

type Answer = unknown | ((call: { url: URL; body: Record<string, unknown> | undefined }) => unknown)

/** A fake site by the path under `/rest/api/3`; a `Response` goes as it is, anything else as JSON. */
async function connect(routes: Record<string, Answer> = {}, issues: unknown[] = []) {
  const calls: { path: string; url: URL; body: Record<string, unknown> | undefined }[] = []
  const defaults: Record<string, Answer> = {
    '/myself': BOT,
    '/issueLinkType': {
      issueLinkTypes: [
        { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        { name: 'Relates', inward: 'relates to', outward: 'relates to' },
        { name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
      ],
    },
    '/priority/search': { values: ['Highest', 'High', 'Medium', 'Low', 'Lowest'].map((name, id) => ({ id: String(id), name })) },
    '/project/ABC': { lead: LEAD },
    '/project/ABC/versions': [],
    '/search/jql': ({ body }: { body: Record<string, unknown> | undefined }) => ({ issues: String(body?.jql).includes('timespent') ? [] : issues }),
  }
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    const path = url.pathname.slice('/rest/api/3'.length)
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>)
    calls.push({ path, url, body })
    const route = routes[path] ?? defaults[path]
    if (route === undefined) throw new Error(`unexpected call: ${path}`)
    const answer: unknown = typeof route === 'function' ? route({ url, body }) : route
    return answer instanceof Response ? answer : Response.json(answer)
  }
  const source = await connectJira({ values: VALUES, projects: { app: { key: 'ABC' } } }, 1_000, fetcher as typeof fetch, () => {})
  return { source: await source.importSource!('app'), calls }
}

const at = (minute: number) => `2026-11-02T10:${String(minute).padStart(2, '0')}:00.000+0000`
const ms = (minute: number) => Date.parse(at(minute))
const doc = (...content: AdfNode[]): AdfNode => ({ type: 'doc', version: 1, content })
const paragraph = (text: string): AdfNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const media = (alt: string): AdfNode => ({ type: 'mediaSingle', content: [{ type: 'media', attrs: { type: 'file', id: 'media-id', alt } }] })
const SHOT = { id: '100', filename: 'shot (1).png', mimeType: 'image/png', size: 4 }
const NOTE = { id: '1001', filename: 'note.txt', mimeType: 'text/plain', size: 7 }
const SHOT_URL = `${SITE}/secure/attachment/100/shot%20%281%29.png`

describe('the tasks of a Jira project', () => {
  it('gives every issue by number with its fields', async () => {
    const { source, calls } = await connect({}, [
      issue('ABC-10', { status: BACKLOG, priority: null, created: at(1), creator: LEAD }),
      issue('ABC-2', {
        summary: 'Closed one', status: DONE, priority: { id: '1', name: 'Highest' }, created: at(0), creator: BOT, resolutiondate: at(9), labels: ['bug'], timetracking: { originalEstimateSeconds: 1200 },
        components: [{ id: '1', name: 'Server' }, { id: '2', name: 'UI' }], fixVersions: [{ id: '2', name: 'v2', releaseDate: '2026-12-01' }, { id: '1', name: 'v1', releaseDate: '2026-11-01' }],
      }),
    ])
    const tasks = await source.tasks()
    expect(tasks[0]).toEqual({
      ref: '12', number: 2, id: 'ABC-2', title: 'Closed one', description: '', images: [], status: { name: 'Done', category: 'Won' }, priority: 'urgent', milestone: 'v1', component: 'Server',
      labels: ['bug'], estimate: 20, parent: null, blocks: [], blockedBy: [], related: [], createdAt: ms(0), createdBy: { kind: 'agent', name: 'Example Bot' }, closedAt: ms(9), modifiedAt: null,
    })
    expect(tasks[1]).toMatchObject({ id: 'ABC-10', status: { category: 'UnStarted' }, priority: 'none', milestone: null, component: null, estimate: null, createdBy: { kind: 'user', name: 'Jane Roe' }, closedAt: null })
    const search = calls.find((call) => call.path === '/search/jql' && !String(call.body?.jql).includes('timespent'))!
    expect(search.body).toMatchObject({ jql: 'project = "ABC" ORDER BY key', fields: expect.arrayContaining(['description', 'attachment', 'creator', 'created']) })
  })

  it('follows the pages of the search and reads the project once', async () => {
    const { source, calls } = await connect({
      '/search/jql': ({ body }: { body: Record<string, unknown> }) => (body.nextPageToken === 'next' ? { issues: [issue('ABC-2')] } : { issues: [issue('ABC-1')], nextPageToken: 'next' }),
    })
    expect((await source.tasks()).map((task) => task.id)).toEqual(['ABC-1', 'ABC-2'])
    const count = calls.length
    await source.tasks()
    expect(calls).toHaveLength(count)
  })

  it('takes the closing of a workflow without resolutions from the change of the category, and none of an open issue', async () => {
    const { source } = await connect({}, [issue('ABC-1', { status: DONE, resolutiondate: null, statuscategorychangedate: at(7) }), issue('ABC-2', { status: TODO, statuscategorychangedate: at(7) })])
    expect((await source.tasks()).map((task) => task.closedAt)).toEqual([ms(7), null])
  })

  it('gives the parent and the links from both sides, a link of any other type as related, another project’s as foreign', async () => {
    const { source } = await connect({}, [
      issue('ABC-1', {
        issuelinks: [
          { type: { name: 'Blocks' }, outwardIssue: ref('ABC-2') },
          { type: { name: 'Blocks' }, inwardIssue: ref('WEB-5') },
          { type: { name: 'Relates' }, inwardIssue: ref('ABC-2') },
          { type: { name: 'Duplicate' }, outwardIssue: ref('ABC-2') },
        ],
      }),
      issue('ABC-2', { parent: ref('ABC-1'), issuelinks: [{ type: { name: 'Blocks' }, inwardIssue: ref('ABC-1') }] }),
      issue('ABC-3', { parent: ref('WEB-1') }),
    ])
    const [first, second, third] = await source.tasks()
    expect(first).toMatchObject({ blocks: [{ ref: '12', id: 'ABC-2', foreign: false }], blockedBy: [{ ref: 'WEB-5', id: 'WEB-5', foreign: true }], related: [{ ref: '12', id: 'ABC-2', foreign: false }] })
    expect(second).toMatchObject({ parent: { ref: '11', id: 'ABC-1', foreign: false }, blockedBy: [{ ref: '11' }], blocks: [] })
    expect(third!.parent).toEqual({ ref: 'WEB-1', id: 'WEB-1', foreign: true })
  })

  it('stands a picture of the description at the attachment’s own address', async () => {
    const { source } = await connect({}, [issue('ABC-1', { attachment: [SHOT, NOTE], description: doc(paragraph('Look:'), media('shot (1).png'), media('note.txt'), media('lost.png')) })])
    const [task] = await source.tasks()
    expect(task!.description).toBe(`Look:\n\n![shot (1).png](${SHOT_URL})\n\n[note.txt](${SITE}/secure/attachment/1001/note.txt)\n\n(attachment: lost.png)`)
    expect(task!.images).toEqual([{ ref: SHOT_URL, file: '100' }, { ref: `${SITE}/secure/attachment/1001/note.txt`, file: '1001' }])
  })
})

describe('the comments and files of a Jira issue', () => {
  const comment = (id: string, change: Partial<JiraComment> = {}): JiraComment => ({ id, author: JOHN, created: at(1), body: doc(paragraph('Hello')), ...change })

  it('gives the journal oldest first with its authors and the files of its texts', async () => {
    const pages = [[comment('2', { created: at(5), author: BOT, body: doc(media('note.txt')) })], [comment('1'), comment('3', { created: at(6), author: null })]]
    const { source, calls } = await connect(
      { '/issue/ABC-1/comment': ({ url }: { url: URL }) => ({ comments: url.searchParams.get('startAt') === '0' ? pages[0] : pages[1], total: 3 }) },
      [issue('ABC-1', { attachment: [NOTE] })],
    )
    const link = `${SITE}/secure/attachment/1001/note.txt`
    expect(await source.comments('11')).toEqual([
      { ref: '1', author: PERSON, at: ms(1), body: 'Hello', images: [], files: [], replyTo: null },
      { ref: '2', author: { kind: 'agent', name: 'Example Bot' }, at: ms(5), body: `[note.txt](${link})`, images: [{ ref: link, file: '1001' }], files: ['1001'], replyTo: null },
      { ref: '3', author: null, at: ms(6), body: 'Hello', images: [], files: [], replyTo: null },
    ])
    expect(calls.filter((call) => call.path.endsWith('/comment'))).toHaveLength(2)
  })

  it('gives every attachment of the issue and reads it past the redirect', async () => {
    const { source, calls } = await connect({ '/attachment/content/100': () => new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } }) }, [issue('ABC-1', { attachment: [SHOT, NOTE] })])
    const files = await source.files('11')
    expect(files.map(({ key, name, type, size }) => ({ key, name, type, size }))).toEqual([
      { key: '100', name: 'shot (1).png', type: 'image/png', size: 4 },
      { key: '1001', name: 'note.txt', type: 'text/plain', size: 7 },
    ])
    expect(await files[0]!.read()).toEqual(new Uint8Array([1, 2]))
    expect(files[0]!.size).toBe(2)
    expect(calls.at(-1)!.url.searchParams.get('redirect')).toBe('false')
  })

  it('refuses an issue of another project', async () => {
    const { source } = await connect({}, [issue('ABC-1')])
    await expect(source.files('99')).rejects.toThrow('issue 99 is not one of project ABC')
  })
})

describe('the versions of a Jira project', () => {
  it('gives each with its date, description and a status by its release and archive', async () => {
    const { source } = await connect({
      '/project/ABC/versions': [
        { id: '1', name: 'v1', releaseDate: '2026-11-01', released: true, archived: true, description: 'The first' },
        { id: '2', name: 'v2', released: false },
        { id: '3', name: 'v3', archived: true },
      ],
    })
    expect(await source.milestones()).toEqual([
      { name: 'v1', date: Date.parse('2026-11-01'), status: 'completed', description: 'The first', closedAt: null },
      { name: 'v2', date: null, status: 'planned', description: '', closedAt: null },
      { name: 'v3', date: null, status: 'canceled', description: '', closedAt: null },
    ])
    expect(source.milestoneGaps).toEqual(['closedAt'])
  })
})

describe('the change log of a Jira issue', () => {
  let ids = 1
  const entry = (minute: number, ...items: Record<string, unknown>[]): JiraHistory => ({ id: String(ids++), author: JOHN, created: at(minute), items })
  const item = (field: string, from: string | null, fromString: string | null, to: string | null, toString: string | null, more: Record<string, unknown> = {}) =>
    ({ field, fieldtype: 'jira', fieldId: field, from, fromString, to, toString, ...more })

  async function changes(history: JiraHistory[], fields: Parameters<typeof issue>[1] = {}, routes: Record<string, Answer> = {}) {
    const { source } = await connect({ '/issue/ABC-1/changelog': { values: history, total: history.length }, ...routes }, [issue('ABC-1', fields), issue('ABC-2')])
    return (await source.changes!('11')).map(({ field, from, to }) => [field, from, to])
  }

  it('gives the fields of one value with the author and the time', async () => {
    const { source } = await connect(
      { '/issue/ABC-1/changelog': { values: [entry(3, item('status', '1', 'To Do', '2', 'Done'), item('resolution', null, null, '1', 'Done'))], total: 1 } },
      [issue('ABC-1')],
    )
    expect(await source.changes!('11')).toEqual([{ at: ms(3), author: PERSON, field: 'status', from: 'To Do', to: 'Done' }])
    expect(
      await changes([
        entry(1, item('summary', null, 'Old', null, 'New')),
        entry(2, item('priority', '3', 'Medium', '1', 'Highest')),
        entry(3, item('priority', '4', 'Low', '5', 'Lowest')),
        entry(4, item('timeoriginalestimate', null, null, '1200', '1200')),
        entry(5, item('labels', null, 'one two', null, 'two three')),
      ]),
    ).toEqual([['title', 'Old', 'New'], ['priority', 'medium', 'urgent'], ['estimate', null, '20'], ['label', 'one', null], ['label', null, 'three']])
  })

  it('reads every page', async () => {
    const log = [entry(1, item('summary', null, 'A', null, 'B')), entry(2, item('summary', null, 'B', null, 'C'))]
    const page = ({ url }: { url: URL }) => ({ values: log.slice(Number(url.searchParams.get('startAt')), Number(url.searchParams.get('startAt')) + 1), total: 2 })
    expect(await changes([], {}, { '/issue/ABC-1/changelog': page })).toEqual([['title', 'A', 'B'], ['title', 'B', 'C']])
  })

  it('passes over a custom field that bears a system field’s name and an item with no new text', async () => {
    const cleared: Record<string, unknown> = { field: 'summary', fieldtype: 'jira', fieldId: 'summary', fromString: 'Old' }
    expect(await changes([entry(1, item('status', null, 'A', null, 'B', { fieldtype: 'custom', fieldId: 'customfield_10001' })), entry(2, cleared)])).toEqual([['title', 'Old', null]])
  })

  it('replays the versions to the one the task would have shown', async () => {
    const v1 = { id: '1', name: 'v1', releaseDate: '2026-11-01' }
    const v2 = { id: '2', name: 'v2', releaseDate: '2026-12-01' }
    const version = (from: string | null, to: string | null) => item('Fix Version', from, from && `v${from}`, to, to && `v${to}`, { fieldId: 'fixVersions' })
    // Set at creation, v2 has no item of its own; adding the later v3 changes nothing the task shows.
    expect(await changes([entry(1, version(null, '3')), entry(2, version(null, '1'), version('3', null)), entry(3, version('1', null))], { fixVersions: [v2] }, { '/project/ABC/versions': [v1, v2, { id: '3', name: 'v3', releaseDate: '2027-01-01' }] }))
      .toEqual([['milestone', 'v2', 'v1'], ['milestone', 'v1', 'v2']])
  })

  it('gives the component the task shows, moved in one entry as one change', async () => {
    const component = (from: string | null, to: string | null) => item('Component', from, from && `Part ${from}`, to, to && `Part ${to}`, { fieldId: 'components' })
    expect(await changes([entry(1, component('1', null), component(null, '2'))], { components: [{ id: '2', name: 'Part 2' }] })).toEqual([['component', 'Part 1', 'Part 2']])
  })

  it('knows a link’s kind by the words of the site’s types and leaves out unknown ones', async () => {
    const link = (from: string | null, before: string | null, to: string | null, after: string | null) => item('Link', from, before, to, after, { fieldId: 'issuelinks' })
    expect(
      await changes([
        entry(1, link(null, null, 'ABC-2', 'This issue blocks ABC-2')),
        entry(2, link('ABC-2', 'This issue blocks ABC-2', null, null)),
        entry(3, link(null, null, 'WEB-5', 'This issue is blocked by WEB-5')),
        entry(4, link(null, null, 'ABC-2', 'This issue is duplicated by ABC-2')),
        entry(5, link(null, null, 'ABC-2', 'This issue causes ABC-2')),
      ]),
    ).toEqual([['blocks', null, 'ABC-2'], ['blocks', 'ABC-2', null], ['blockedBy', null, 'WEB-5'], ['relates', null, 'ABC-2']])
  })

  it('gives one move of the parent that stands under several names once, its former parent known from the log', async () => {
    const association = (from: string | null, before: string | null, to: string | null, after: string | null) => ({ field: 'IssueParentAssociation', fieldtype: 'jira', from, fromString: before, to, toString: after })
    expect(
      await changes([
        entry(1, association(null, null, '12', 'ABC-2'), item('Epic Link', null, null, '12', 'ABC-2', { fieldtype: 'custom', fieldId: 'customfield_10014' })),
        entry(2, association(null, null, '90', 'WEB-9')),
        entry(3, association('90', null, '12', null)),
        entry(4, association('12', 'ABC-2', null, null)),
      ]),
    ).toEqual([['parent', null, 'ABC-2'], ['parent', 'ABC-2', 'WEB-9'], ['parent', 'WEB-9', 'ABC-2'], ['parent', 'ABC-2', null]])
  })
})

describe('what the import says of the Jira project itself', () => {
  const logged = (answer: Answer) => ({ '/search/jql': answer })

  it('names the time reports only where someone logged work', async () => {
    expect((await connect()).source.timeReports).toBe(false)
    expect((await connect(logged({ issues: [issue('ABC-1')] }))).source.timeReports).toBe(true)
    expect((await connect(logged(() => Response.json({ errorMessages: ["Field 'timespent' does not exist"] }, { status: 400 })))).source.timeReports).toBe(false)
    await expect(connect(logged(() => Response.json({}, { status: 500 })))).rejects.toThrow('HTTP 500')
  })

  it('asks again after a refusal that passes by itself', async () => {
    const { source } = await connect()
    const passes = [new TrackerRateLimited('jira: rate limited', null), new JiraHttpError(503, ''), new TypeError('fetch failed'), Object.assign(new Error('late'), { name: 'TimeoutError' })]
    expect(passes.map((error) => source.transient!(error))).toEqual([true, true, true, true])
    expect(source.transient!(new JiraHttpError(403, ''))).toBe(false)
  })
})

describe('a project copied to Jira that comes back', () => {
  const at = Date.UTC(2026, 0, 2, 3, 4)

  it.each([
    ['a person', { author: 'person', model: null }],
    ['the service', { author: 'service', model: null }],
    ['an agent', { author: 'agent', model: null }],
    ['an agent of a model with Markdown in its name', { author: 'agent', model: 'Claude | example_model-5[1m]' }],
  ] as const)('knows the journal entry of %s after the comment went through ADF', (_, who) => {
    for (const body of ['Written *here*', '- a list\n- of two', ''])
      expect(copiedEntry(adfToMarkdown(markdownToAdf(journalEntry({ at, body, ...who } as Parameters<typeof journalEntry>[0]))))).toBe(true)
  })
})
