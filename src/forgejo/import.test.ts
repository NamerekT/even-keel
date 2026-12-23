import { describe, expect, it } from 'vitest'
import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { comment, issue, milestone, REPO, WEB } from './fixture.js'
import type { ForgejoTimelineEvent } from './model.js'
import { connectForgejo } from './source.js'

const SHOT = '11111111-1111-4111-8111-111111111111'
const NOTE = '22222222-2222-4222-8222-222222222222'
const QUOTED = '33333333-3333-4333-8333-333333333333'
const OTHER = { owner: 'example-org', name: 'web', full_name: 'example-org/web' }
const BASE = '/repos/example-org/app'

type Answer = Response | unknown[] | Record<string, unknown>

/**
 * A fake server by the path under `/api/v1`, an attachment by its whole address. A list is served 50 rows a page with
 * its whole length as the total, but the timeline's total is the page's own length, as Forgejo and Gitea give it.
 */
async function connect(routes: Record<string, Answer | (() => Answer)>, web = WEB) {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const defaults: Record<string, Answer> = { '/user': { login: 'bot' }, [`${BASE}/teams`]: new Response('', { status: 405 }) }
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, init })
    const parsed = new URL(url)
    const path = url.startsWith(`${web}/api/v1`) ? parsed.pathname.slice(new URL(`${web}/api/v1`).pathname.length) : url
    const route = routes[path] ?? defaults[path] ?? []
    const answer = typeof route === 'function' ? route() : route
    // A new answer each time: cancelling a clone's body waits for the other copy's.
    if (answer instanceof Response) {
      const bytes = await answer.clone().arrayBuffer()
      return new Response(bytes.byteLength === 0 ? null : bytes, { status: answer.status, headers: answer.headers })
    }
    if (!Array.isArray(answer)) return Response.json(answer)
    const page = Number(parsed.searchParams.get('page') ?? '1')
    const rows = answer.slice((page - 1) * 50, page * 50)
    return Response.json(rows, { headers: { 'x-total-count': String(path.endsWith('/timeline') ? rows.length : answer.length) } })
  }
  const source = await connectForgejo(
    { web, token: 'example-token', projects: { app: { key: 'APP', value: 'example-org/app' }, web: { key: 'WEB', value: 'example-org/web' } } },
    1_000, fetcher as typeof fetch, () => {},
  )
  return { source: await source.importSource!('app'), calls }
}

const at = (second: number) => `2026-11-02T10:00:${String(second).padStart(2, '0')}Z`
const ms = (second: number) => Date.parse(at(second))
let ids = 100
const event = (type: string, second: number, change: Partial<ForgejoTimelineEvent> = {}): ForgejoTimelineEvent => ({ id: ids++, type, created_at: at(second), user: { login: 'john-doe' }, ...change })
const JOHN = { kind: 'person', name: 'john-doe' }

describe('the tasks of a Forgejo repository', () => {
  it('gives every issue by number with its fields, no pull requests', async () => {
    const { source, calls } = await connect({
      [`${BASE}/issues`]: [
        issue({ number: 3, title: 'Closed one', state: 'closed', created_at: at(1), closed_at: at(9), user: { login: 'bot' }, labels: [{ id: 5, name: 'priority/high' }, { id: 6, name: 'bug' }] }),
        issue({ number: 2, pull_request: {} }),
        issue({ number: 1, body: null, created_at: at(0), user: { login: 'example-org' }, milestone: null, labels: null }),
      ],
    })
    const tasks = await source.tasks()
    expect(tasks.map((task) => task.id)).toEqual(['APP-1', 'APP-3'])
    expect(tasks[0]).toEqual({
      ref: '1', number: 1, id: 'APP-1', title: 'Example issue', description: '', images: [], status: { name: 'Open', category: 'ToDo' }, priority: 'none',
      milestone: null, component: null, labels: [], estimate: null, parent: null, blocks: [], blockedBy: [], related: [], createdAt: ms(0),
      createdBy: { kind: 'user', name: 'example-org' }, closedAt: null, modifiedAt: null,
    })
    expect(tasks[1]).toMatchObject({ status: { name: 'Closed', category: 'Won' }, priority: 'high', labels: ['bug'], milestone: 'v1.0', closedAt: ms(9), createdBy: { kind: 'agent', name: 'bot' } })
    expect(calls.some((call) => call.url.includes('type=issues') && call.url.includes('state=all'))).toBe(true)
  })

  it('names the author of a migrated issue as its old server did, and an organization as no user', async () => {
    const { source } = await connect({
      [`${BASE}/teams`]: [],
      [`${BASE}/issues`]: [issue({ number: 1, user: { login: 'bot' }, original_author: 'octocat' }), issue({ number: 2, user: { login: 'example-org' } })],
    })
    expect((await source.tasks()).map((task) => task.createdBy)).toEqual([{ kind: 'person', name: 'octocat' }, { kind: 'person', name: 'example-org' }])
  })

  it('reads the dependencies of closed issues too, from both sides; a pull request and another repository are foreign', async () => {
    const { source } = await connect({
      [`${BASE}/issues`]: [issue({ number: 1 }), issue({ number: 2, state: 'closed' })],
      [`${BASE}/issues/1/dependencies`]: [issue({ number: 2 }), issue({ number: 4, repository: OTHER }), issue({ number: 5, pull_request: {} }), { number: 0, title: 'HIDDEN', repository: null }],
      [`${BASE}/issues/2/blocks`]: [issue({ number: 1 })],
    })
    const [first, second] = await source.tasks()
    expect(first!.blockedBy).toEqual([
      { ref: '2', id: 'APP-2', foreign: false },
      { ref: 'example-org/web#4', id: 'WEB-4', foreign: true },
      { ref: '5', id: 'APP-5', foreign: true },
    ])
    expect(second!.blocks).toEqual([{ ref: '1', id: 'APP-1', foreign: false }])
  })

  it('gives no links where the repository has dependencies off', async () => {
    const off = () => new Response('', { status: 404 })
    const { source } = await connect({ [`${BASE}/issues`]: [issue()], [`${BASE}/issues/1/dependencies`]: off, [`${BASE}/issues/1/blocks`]: off })
    expect(await source.tasks()).toMatchObject([{ blocks: [], blockedBy: [] }])
  })

  it('gives every milestone with its fields, a name once', async () => {
    const { source, calls } = await connect({
      [`${BASE}/milestones`]: [
        milestone({ id: 1, title: 'v1', description: 'First', state: 'closed', closed_at: at(5) }),
        milestone({ id: 2, title: 'v2', due_on: null, description: '' }),
        milestone({ id: 3, title: 'V2' }),
      ],
    })
    expect(await source.milestones()).toEqual([
      { name: 'v1', date: Date.parse('2026-11-01T00:00:00Z'), status: 'completed', description: 'First', closedAt: ms(5) },
      { name: 'v2', date: null, status: 'planned', description: '', closedAt: null },
    ])
    expect(calls.at(-1)!.url).toContain('state=all')
  })

  it('names time reports among the losses only when the repository has some', async () => {
    const has = async (times: Answer) => (await connect({ [`${BASE}/times`]: times })).source.timeReports
    expect(await has([{ id: 1, time: 60 }])).toBe(true)
    expect(await has([])).toBe(false)
    expect(await has(new Response('', { status: 400 }))).toBe(false)
  })
})

describe('the journal and files of a Forgejo issue', () => {
  const body = `See ![a shot](/attachments/${SHOT}) and ${WEB}/attachments/${SHOT}, not https://other.example.com/attachments/${NOTE}`

  it('gives the comments oldest first, an attachment of the text by each of its links', async () => {
    const { source } = await connect({
      [`${BASE}/issues`]: [issue({ body })],
      [`${BASE}/issues/1/comments`]: [
        comment(2, { body: 'plain', user: { login: 'bot' }, assets: [{ uuid: NOTE, name: 'note.txt', size: 2 }] }),
        comment(1, { body }),
      ],
    })
    // The longer address goes first: the relative one is a part of it, and the import replaces them in turn.
    const images = [{ ref: `${WEB}/attachments/${SHOT}`, file: SHOT }, { ref: `/attachments/${SHOT}`, file: SHOT }]
    expect((await source.tasks())[0]!.images).toEqual(images)
    expect(await source.comments('1')).toEqual([
      { ref: '1', author: JOHN, at: Date.parse('2026-10-01T00:00:01Z'), body, images, files: [SHOT], replyTo: null },
      { ref: '2', author: { kind: 'agent', name: 'bot' }, at: Date.parse('2026-10-01T00:00:02Z'), body: 'plain', images: [], files: [NOTE], replyTo: null },
    ])
  })

  it('lists attachments of the issue, its comments and its texts once, asking for the comments once', async () => {
    const { source, calls } = await connect({
      [`${BASE}/issues`]: [issue({ body: `![a shot](/attachments/${SHOT}) ![quoted](/example-org/app/attachments/${QUOTED})`, assets: [{ uuid: SHOT, name: 'shot.png', size: 3 }] })],
      [`${BASE}/issues/1/comments`]: [comment(1, { assets: [{ uuid: NOTE, name: 'note.txt', size: 2 }, { uuid: SHOT, name: 'shot.png', size: 3 }] })],
      [`${WEB}/attachments/${QUOTED}`]: new Response('png', { headers: { 'content-type': 'image/png' } }),
    })
    const [files] = await Promise.all([source.files('1'), source.comments('1')])
    expect(files.map(({ key, name, type, size }) => ({ key, name, type, size }))).toEqual([
      { key: SHOT, name: 'shot.png', type: 'image/png', size: 3 },
      { key: QUOTED, name: 'quoted', type: '', size: null },
      { key: NOTE, name: 'note.txt', type: '', size: 2 },
    ])
    expect(calls.filter((call) => call.url.includes('/issues/1/comments'))).toHaveLength(1)
    expect(new TextDecoder().decode(await files[1]!.read() as Uint8Array)).toBe('png')
    expect(files[1]).toMatchObject({ name: 'quoted.png', type: 'image/png', size: 3 })
    expect(new Headers(calls.at(-1)!.init?.headers).get('authorization')).toBe('token example-token')
  })

  it('knows the links of a server under a path prefix', async () => {
    const web = `${WEB}/git`
    const { source } = await connect({ [`${BASE}/issues`]: [issue({ body: `![a](/git/attachments/${SHOT}) ![b](${web}/attachments/${NOTE})` })] }, web)
    expect((await source.tasks())[0]!.images.map((image) => image.file).sort()).toEqual([SHOT, NOTE])
  })

  const redirected = (location: string) => connect({
    [`${BASE}/issues`]: [issue({ assets: [{ uuid: SHOT, name: 'shot.png', size: 3 }] })],
    [`${WEB}/attachments/${SHOT}`]: new Response(null, { status: 302, headers: { location } }),
    'https://storage.example.com/shot?signature=1': new Response('png', { headers: { 'content-type': 'image/png' } }),
  })

  it('follows a redirect to the object storage without the token', async () => {
    const { source, calls } = await redirected('https://storage.example.com/shot?signature=1')
    expect(new TextDecoder().decode(await (await source.files('1'))[0]!.read() as Uint8Array)).toBe('png')
    expect(new Headers(calls.at(-1)!.init?.headers).has('authorization')).toBe(false)
  })

  it('takes no sign-in page for a file', async () => {
    const { source } = await redirected('/user/login')
    await expect((await source.files('1'))[0]!.read()).rejects.toThrow('/user/login')
  })
})

describe('the change log of a Forgejo issue', () => {
  const log = async (timeline: unknown[], more: Record<string, Answer | (() => Answer)> = {}) => {
    const { source, calls } = await connect({ [`${BASE}/issues`]: [issue({ number: 1 }), issue({ number: 2 })], [`${BASE}/issues/1/timeline`]: timeline, ...more })
    return { changes: await source.changes!('1'), source, calls }
  }
  const fields = (changes: { field: string; from: string | null; to: string | null }[]) => changes.map(({ field, from, to }) => [field, from, to])

  it('gives the status, title, milestone, labels and the priority of a priority label', async () => {
    const { changes } = await log([
      event('label', 1, { body: '1', label: { name: 'bug' } }),
      event('label', 1, { body: '1', label: { name: 'priority/low' } }),
      event('milestone', 2, { milestone: { title: 'v1' }, old_milestone: null }),
      event('comment', 3, { body: 'text' }),
      event('change_title', 4, { old_title: 'Old', new_title: 'New', user: { login: 'bot' } }),
      event('close', 5),
      event('reopen', 6),
      event('label', 7, { body: '', label: { name: 'bug' } }),
      event('label', 7, { body: '1', label: { name: 'priority/high' } }),
      event('label', 8, { body: '1', label: null }),
      event('milestone', 9, { old_milestone: { title: 'v1' }, milestone: null }),
      null,
    ])
    expect(fields(changes)).toEqual([
      ['label', null, 'bug'],
      ['priority', null, 'low'],
      ['milestone', null, 'v1'],
      ['title', 'Old', 'New'],
      ['status', 'Open', 'Closed'],
      ['status', 'Closed', 'Open'],
      ['label', 'bug', null],
      ['priority', 'low', 'high'],
      ['milestone', 'v1', null],
    ])
    expect(changes[3]).toMatchObject({ at: ms(4), author: { kind: 'agent', name: 'bot' } })
    expect(changes[4]!.author).toEqual(JOHN)
  })

  it('reads the timeline past its first page, whose total is the page\'s own length', async () => {
    const { changes } = await log([...Array.from({ length: 60 }, (_, index) => event('comment', index % 60)), event('close', 59)])
    expect(fields(changes)).toEqual([['status', 'Open', 'Closed']])
  })

  const on = (number: number, repository = REPO) => ({ dependent_issue: { number, repository } })

  // Forgejo writes an event of one kind on both issues, the waiting one's first; a removal's order says nothing.
  it('tells who waits by the order of the pair\'s events, a removal by the adding before it', async () => {
    const { changes } = await log(
      [
        event('add_dependency', 1, { id: 10, ...on(2) }),
        event('remove_dependency', 2, { id: 13, ...on(2) }),
        event('add_dependency', 3, { id: 15, ...on(2) }),
        event('remove_dependency', 4, { id: 16, ...on(2) }),
      ],
      {
        [`${BASE}/issues/2/timeline`]: [
          event('add_dependency', 1, { id: 11, ...on(1) }),
          event('remove_dependency', 2, { id: 12, ...on(1) }),
          event('add_dependency', 3, { id: 14, ...on(1) }),
          event('remove_dependency', 4, { id: 17, ...on(1) }),
        ],
      },
    )
    expect(fields(changes)).toEqual([['blockedBy', null, 'APP-2'], ['blockedBy', 'APP-2', null], ['blocks', null, 'APP-2'], ['blocks', 'APP-2', null]])
  })

  it('leaves out a link whose other issue it cannot read, and stops when the server fails', async () => {
    const timeline = [event('add_dependency', 1, on(4, OTHER)), event('remove_dependency', 2, on(4, OTHER))]
    const other = '/repos/example-org/web/issues/4/timeline'
    expect((await log(timeline, { [other]: () => new Response('', { status: 404 }) })).changes).toEqual([])
    await expect(log(timeline, { [other]: () => new Response('', { status: 502 }) })).rejects.toThrow('502')
  })

  it('reads the other issue again for a link added since it was read', async () => {
    const pair = [event('add_dependency', 1, { id: 21, ...on(1) })]
    const { source } = await log([event('add_dependency', 1, { id: 20, ...on(2) })], { [`${BASE}/issues/2/timeline`]: () => pair, [`${BASE}/issues/1/timeline`]: () => first })
    pair.push(event('add_dependency', 5, { id: 31, ...on(1) }))
    first.push(event('remove_dependency', 3, { id: 25, ...on(2) }), event('add_dependency', 5, { id: 30, ...on(2) }))
    expect(fields(await source.changes!('1'))).toEqual([['blockedBy', null, 'APP-2'], ['blockedBy', 'APP-2', null], ['blockedBy', null, 'APP-2']])
  })
  const first: ForgejoTimelineEvent[] = [event('add_dependency', 1, { id: 20, ...on(2) })]
})

describe('a refusal that passes by itself', () => {
  it('is the server\'s failure, its limit, a timeout or the network', async () => {
    const { source } = await connect({})
    const failure = async (status: number) => {
      const { source: refusing } = await connect({ [`${BASE}/issues`]: new Response('', { status }) })
      return refusing.tasks().then(() => null, (error: unknown) => error)
    }
    for (const status of [429, 500, 503]) expect(source.transient!(await failure(status)), String(status)).toBe(true)
    for (const status of [401, 403, 404, 422]) expect(source.transient!(await failure(status)), String(status)).toBe(false)
    expect(source.transient!(new TrackerRateLimited('limited', null))).toBe(true)
    expect(source.transient!(new DOMException('timed out', 'TimeoutError'))).toBe(true)
    expect(source.transient!(new TypeError('fetch failed'))).toBe(true)
    expect(source.transient!(new Error('forgejo: no such issue'))).toBe(false)
  })
})
