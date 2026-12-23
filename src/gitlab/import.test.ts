import { describe, expect, it } from 'vitest'
import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { issue, linked, note } from './fixture.js'
import type { GitlabDiscussion, GitlabIssue, GitlabNote } from './model.js'
import { connectGitlab } from './source.js'

const WEB = 'https://gitlab.example.com'
const PATH = 'group/subgroup/app'
const BASE = `/projects/${encodeURIComponent(PATH)}`
const SHOT = `${'a'.repeat(32)}/shot.png`
const REPORT = `${'b'.repeat(32)}/report.pdf`
const SHOT_API = `${BASE}/uploads/${SHOT}`
const PROJECT = { id: 10, path_with_namespace: PATH, namespace: { kind: 'group', path: 'subgroup', full_path: 'group/subgroup' } }

type Answer = Response | unknown[] | Record<string, unknown>
type Item = { iid: string; title: string; state: string; webUrl: string }

const item = (iid: number, path = `${PATH}/-/issues`): Item => ({ iid: String(iid), title: `Item ${iid}`, state: 'OPEN', webUrl: `${WEB}/${path}/${iid}` })
const own = (iid: number, change: Partial<GitlabIssue> = {}) =>
  issue({ iid, web_url: `${WEB}/${PATH}/-/issues/${iid}`, labels: [], milestone: null, created_at: '2026-10-01T10:00:00Z', author: { id: 9, username: 'bot' }, ...change })
const alone = (each: GitlabNote): GitlabDiscussion => ({ individual_note: true, notes: [each] })
const system = (id: number, body: string, at: string) => alone(note(id, { system: true, body, created_at: at, author: { id: 5, username: 'jdoe' } }))

/** A fake server by the path under `/api/v4`; the hierarchy by issue, everything else empty. */
async function connect(routes: Record<string, Answer | (() => Answer)>, parents: Record<number, Item> = {}, timelogs: Answer = { data: { project: { timelogs: { nodes: [] } } } }) {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const defaults: Record<string, Answer> = { '/user': { id: 9, username: 'bot' }, [BASE]: PROJECT }
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, init })
    if (url === `${WEB}/api/graphql`) {
      const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: { iids?: string[] } }
      if (query.includes('timelogs')) return Response.json(timelogs)
      const nodes = variables.iids!.map((iid) => ({ iid, widgets: [{ parent: parents[Number(iid)] ?? null, children: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } }] }))
      return Response.json({ data: { project: { workItems: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } } })
    }
    const path = url.startsWith(`${WEB}/api/v4`) ? url.slice(`${WEB}/api/v4`.length).split('?')[0]! : url
    const route = routes[path] ?? defaults[path] ?? []
    const answer = typeof route === 'function' ? route() : route
    return answer instanceof Response ? answer : Response.json(answer, { headers: { 'x-next-page': '' } })
  }
  const settings = { web: WEB, token: 'example-token', projects: { app: { key: 'APP', value: PATH }, web: { key: 'WEB', value: 'group/subgroup/web' } } }
  const source = await connectGitlab(settings, 5_000, fetcher as typeof fetch, () => {})
  return { source: await source.importSource!('app'), calls }
}

describe('gitlabImport tasks', () => {
  it('reads every issue with its fields, the priority label out of the labels', async () => {
    const { source, calls } = await connect({
      [`${BASE}/issues`]: [
        own(2, { state: 'closed', closed_at: '2026-10-05T10:00:00Z', author: { id: 5, username: 'jdoe' }, description: null }),
        own(1, { labels: ['priority::high', 'bug'], milestone: { id: 20, title: 'v1.0', due_date: null, state: 'active' }, time_stats: { time_estimate: 5400 } }),
        own(2),
      ],
    })
    const [first, second, ...rest] = await source.tasks()
    expect(rest).toEqual([])
    expect(first).toMatchObject({
      ref: '1', number: 1, id: 'APP-1', status: { name: 'Opened', category: 'ToDo' }, priority: 'high', labels: ['bug'], milestone: 'v1.0', component: null, estimate: 90,
      createdAt: Date.parse('2026-10-01T10:00:00Z'), createdBy: { kind: 'agent', name: 'bot' }, closedAt: null, modifiedAt: null,
    })
    expect(second).toMatchObject({ ref: '2', id: 'APP-2' })
    expect(calls.find((call) => call.url.includes('/issues?'))!.url).toContain('state=all&scope=all&order_by=created_at&sort=asc')
  })

  it('gives a closed issue its closing time and an empty description', async () => {
    const { source } = await connect({ [`${BASE}/issues`]: [own(2, { state: 'closed', closed_at: '2026-10-05T10:00:00Z', description: null })] })
    expect((await source.tasks())[0]).toMatchObject({ status: { name: 'Closed', category: 'Won' }, closedAt: Date.parse('2026-10-05T10:00:00Z'), description: '' })
  })

  it('reads the parent and the links, those of another project foreign', async () => {
    const { source } = await connect({
      [`${BASE}/issues`]: [own(1), own(2), own(3)],
      [`${BASE}/issues/1/links`]: [linked('blocks', 2), linked('is_blocked_by', 4, 'group/subgroup/web'), linked('relates_to', 5, 'elsewhere/lib')],
      [`${BASE}/issues/2/links`]: [linked('is_blocked_by', 1)],
    }, { 2: item(1, `${PATH}/-/work_items`), 3: item(7, 'groups/group/-/epics') })
    const [first, second, third] = await source.tasks()
    expect(first).toMatchObject({
      parent: null,
      blocks: [{ ref: '2', id: 'APP-2', foreign: false }],
      blockedBy: [{ ref: 'group/subgroup/web#4', id: 'WEB-4', foreign: true }],
      related: [{ ref: 'elsewhere/lib#5', id: 'elsewhere/lib#5', foreign: true }],
    })
    expect(second).toMatchObject({ parent: { ref: '1', id: 'APP-1', foreign: false }, blockedBy: [{ ref: '1', id: 'APP-1', foreign: false }] })
    expect(third!.parent).toEqual({ ref: 'group&7', id: 'group&7', foreign: true })
  })

  it('marks the owner of a personal project as the user', async () => {
    const { source } = await connect({
      [BASE]: { ...PROJECT, namespace: { kind: 'user', path: 'jdoe', full_path: 'jdoe' } },
      [`${BASE}/issues`]: [own(1, { author: { id: 5, username: 'jdoe' } }), own(2, { author: { id: 6, username: 'someone' } }), own(3, { author: null })],
    })
    expect((await source.tasks()).map((task) => task.createdBy)).toEqual([{ kind: 'user', name: 'jdoe' }, { kind: 'person', name: 'someone' }, null])
  })
})

describe('gitlabImport milestones', () => {
  it('gives the project\'s milestones, and those of its groups only when an issue has them', async () => {
    const group = { id: 30, title: 'Q4', due_date: '2026-12-31', state: 'closed' as const, description: 'The quarter' }
    const { source, calls } = await connect({
      [`${BASE}/milestones`]: [{ id: 20, title: 'v1.0', due_date: null, state: 'active', description: null }, { id: 21, title: 'V1.0', due_date: null, state: 'closed' }],
      [`${BASE}/issues`]: [own(1, { milestone: group }), own(2, { milestone: group })],
    })
    expect(await source.milestones()).toEqual([
      { name: 'v1.0', date: null, status: 'planned', description: '', closedAt: null },
      { name: 'Q4', date: Date.parse('2026-12-31'), status: 'completed', description: 'The quarter', closedAt: null },
    ])
    expect(source.milestoneGaps).toEqual(['closedAt'])
    expect(calls.some((call) => call.url.includes('include_ancestors'))).toBe(false)
  })
})

describe('gitlabImport comments and files', () => {
  const discussions: GitlabDiscussion[] = [
    { individual_note: false, notes: [note(1, { body: `see ![shot](/uploads/${SHOT})` }), note(4, { body: 'a reply', author: { id: 5, username: 'jdoe' } })] },
    alone(note(2, { body: 'changed the description', system: true })),
    alone(note(3, { body: `[report](${WEB}/${PATH}/uploads/${REPORT}) and /uploads/${REPORT}`, author: null })),
  ]

  it('gives the people\'s notes in time order, a reply under the first note of its thread', async () => {
    const { source } = await connect({ [`${BASE}/issues`]: [own(1)], [`${BASE}/issues/1/discussions`]: discussions })
    const comments = await source.comments('1')
    expect(comments.map(({ ref, author, replyTo, files }) => ({ ref, author, replyTo, files }))).toEqual([
      { ref: '1', author: { kind: 'person', name: 'example-user' }, replyTo: null, files: [SHOT] },
      { ref: '3', author: null, replyTo: null, files: [REPORT] },
      { ref: '4', author: { kind: 'person', name: 'jdoe' }, replyTo: '1', files: [] },
    ])
    // The relative address is a part of the full one: the longer goes first.
    expect(comments[1]!.images).toEqual([{ ref: `${WEB}/${PATH}/uploads/${REPORT}`, file: REPORT }, { ref: `/uploads/${REPORT}`, file: REPORT }])
  })

  it('gives each upload of the texts once, reading the thread once for the comments, the files and the log', async () => {
    const { source, calls } = await connect({
      [`${BASE}/issues`]: [own(1, { description: `![shot](/uploads/${SHOT})` })],
      [`${BASE}/issues/1/discussions`]: discussions,
      [SHOT_API]: () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/octet-stream' } }),
    })
    const [, files] = await Promise.all([source.comments('1'), source.files('1'), source.changes!('1')])
    expect(files.map(({ key, name, type, size }) => ({ key, name, type, size }))).toEqual([
      { key: SHOT, name: 'shot.png', type: 'image/png', size: null },
      { key: REPORT, name: 'report.pdf', type: 'application/pdf', size: null },
    ])
    expect(await files[0]!.read()).toEqual(new Uint8Array([1, 2, 3]))
    expect(files[0]).toMatchObject({ type: 'image/png', size: 3 })
    expect(calls.filter((call) => call.url.includes('/discussions'))).toHaveLength(1)
  })

  it('follows a redirect to the object storage without the token, and not one to the server itself', async () => {
    let location = 'https://storage.example.com/bucket/shot.png?signature=example'
    const { source, calls } = await connect({
      [`${BASE}/issues`]: [own(1, { description: `![shot](/uploads/${SHOT})` })],
      [SHOT_API]: () => new Response(null, { status: 302, headers: { location } }),
      'https://storage.example.com/bucket/shot.png?signature=example': () => new Response(new Uint8Array([7])),
    })
    const [file] = await source.files('1')
    expect(await file!.read()).toEqual(new Uint8Array([7]))
    expect(new Headers(calls.at(-1)!.init?.headers).has('private-token')).toBe(false)
    location = `${WEB}/users/sign_in`
    await expect(file!.read()).rejects.toThrow('redirected to /users/sign_in')
  })
})

describe('gitlabImport changes', () => {
  const at = (minute: number) => `2026-10-02T10:${String(minute).padStart(2, '0')}:00Z`
  const user = { id: 5, username: 'jdoe' }

  async function log(routes: { state?: unknown[]; label?: unknown[]; milestone?: unknown[]; notes?: GitlabDiscussion[] }) {
    const { source } = await connect({
      [`${BASE}/issues`]: [own(1)],
      [`${BASE}/issues/1/resource_state_events`]: routes.state ?? [],
      [`${BASE}/issues/1/resource_label_events`]: routes.label ?? [],
      [`${BASE}/issues/1/resource_milestone_events`]: routes.milestone ?? [],
      [`${BASE}/issues/1/discussions`]: routes.notes ?? [],
    })
    return source.changes!('1')
  }
  const rows = async (routes: Parameters<typeof log>[0]) => (await log(routes)).map(({ field, from, to }) => [field, from, to])

  it('merges the events and the system notes by time, with their authors', async () => {
    expect(await log({
      state: [{ id: 1, user, created_at: at(3), state: 'closed' }, { id: 2, user: null, created_at: at(5), state: 'reopened' }],
      milestone: [{ id: 1, user, created_at: at(1), action: 'add', milestone: { title: 'v1.0' } }],
      notes: [system(1, 'added time estimate of 1h', at(2))],
    })).toEqual([
      { at: Date.parse(at(1)), author: { kind: 'person', name: 'jdoe' }, field: 'milestone', from: null, to: 'v1.0' },
      { at: Date.parse(at(2)), author: { kind: 'person', name: 'jdoe' }, field: 'estimate', from: null, to: '60' },
      { at: Date.parse(at(3)), author: { kind: 'person', name: 'jdoe' }, field: 'status', from: 'Opened', to: 'Closed' },
      { at: Date.parse(at(5)), author: null, field: 'status', from: 'Closed', to: 'Opened' },
    ])
  })

  it('gives a milestone put over another its former one, which GitLab does not say', async () => {
    const event = (id: number, action: string, title: string | null) => ({ id, user, created_at: at(id), action, milestone: title === null ? null : { title } })
    expect(await rows({ milestone: [event(1, 'add', 'v1.0'), event(2, 'add', 'v2.0'), event(3, 'remove', 'v2.0'), event(4, 'add', null), event(5, 'add', 'v3.0')] })).toEqual([
      ['milestone', null, 'v1.0'], ['milestone', 'v1.0', 'v2.0'], ['milestone', 'v2.0', null], ['milestone', null, 'v3.0'],
    ])
  })

  it('takes a priority label as a change of the priority and skips a label deleted since', async () => {
    const event = (id: number, action: string, name: string | null, minute: number) => ({ id, user, created_at: at(minute), action, label: name === null ? null : { name } })
    expect(await rows({ label: [
      event(1, 'add', 'priority::low', 1), event(2, 'add', 'bug', 1), event(3, 'add', null, 2),
      event(4, 'add', 'priority::high', 3), event(5, 'remove', 'priority::low', 3), event(6, 'remove', 'bug', 4),
    ] })).toEqual([['priority', null, 'low'], ['label', null, 'bug'], ['priority', 'low', 'high'], ['label', 'bug', null]])
  })

  it('reads a title change of either form GitLab wrote', async () => {
    expect(await rows({ notes: [
      system(1, 'changed title from **{-Old-} title** to **{+New+} title**', at(1)),
      system(2, '<p>changed title from <code class="idiff"><span class="idiff left right deletion">New</span> title</code> to <code class="idiff">A &lt;b&gt; &amp; <span class="idiff left right addition">c</span> title</code></p>', at(2)),
      system(3, 'changed the description', at(3)),
    ] })).toEqual([['title', 'Old title', 'New title'], ['title', 'New title', 'A <b> & c title']])
  })

  it('reads an estimate in GitLab\'s units, the former one from the note or the change before', async () => {
    expect(await rows({ notes: [
      system(1, 'added time estimate of 1w 2d 3h 30m', at(1)),
      system(2, 'changed time estimate to 1mo from 1w 2d 3h 30m', at(2)),
      system(3, 'changed time estimate to 20m', at(3)),
      system(4, 'removed time estimate', at(4)),
      system(5, 'added 1h of time spent at 2026-10-02', at(5)),
    ] })).toEqual([['estimate', null, '3570'], ['estimate', '3570', '9600'], ['estimate', '9600', '20'], ['estimate', '20', null]])
  })

  it('reads the parent and the links, a taken off link by the kind it was put on with', async () => {
    expect(await rows({ notes: [
      system(1, 'added #2 as parent issue', at(1)),
      system(2, 'removed parent issue #2', at(2)),
      system(3, 'added group&7 as parent item', at(3)),
      system(4, 'marked this issue as related to #3, web#4, and elsewhere/lib#5', at(4)),
      system(5, 'marked this item as blocked by #6', at(5)),
      system(6, 'marked this issue as blocking #8', at(6)),
      system(7, 'removed the relation with #6', at(7)),
      system(8, 'removed the relation with #99', at(8)),
      system(9, 'marked as related to #9', at(9)),
      system(10, 'marked this issue as a duplicate of #3', at(10)),
      system(11, 'added #12 as child task', at(11)),
    ] })).toEqual([
      ['parent', null, 'APP-2'], ['parent', 'APP-2', null], ['parent', null, 'group&7'],
      ['relates', null, 'APP-3'], ['relates', null, 'WEB-4'], ['relates', null, 'elsewhere/lib#5'],
      ['blockedBy', null, 'APP-6'], ['blocks', null, 'APP-8'], ['blockedBy', 'APP-6', null], ['relates', null, 'APP-9'],
    ])
  })
})

describe('gitlabImport what stays behind and what is asked again', () => {
  it('names the time reports when the project has any, or GitLab does not tell', async () => {
    const reports = async (answer?: Answer) => (await connect({}, {}, answer)).source.timeReports
    expect(await reports()).toBe(false)
    expect(await reports({ data: { project: { timelogs: { nodes: [{ spentAt: '2026-10-01T10:00:00Z' }] } } } })).toBe(true)
    expect(await reports({ errors: [{ message: 'no such field' }] })).toBe(true)
  })

  it('asks again after a limit, a 5xx and the network, not after a refusal', async () => {
    const answers = [429, 502, 403]
    const { source } = await connect({ [`${BASE}/issues`]: () => new Response('', { status: answers.shift()! }) })
    const errors: unknown[] = []
    for (let tried = 0; tried < 3; tried += 1) errors.push(await source.tasks().catch((error: unknown) => error))
    expect(errors[0]).toBeInstanceOf(TrackerRateLimited)
    expect(errors.map((error) => source.transient!(error))).toEqual([true, true, false])
    expect(source.transient!(new TypeError('fetch failed'))).toBe(true)
  })
})
