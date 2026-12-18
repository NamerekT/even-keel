import { expect, it } from 'vitest'
import { blockHash, emptyShapeRows, noteShape } from './shapes.js'

const tool = (name: string, extra: Record<string, unknown> = {}) => ({ name, description: `${name} does things`, input_schema: { type: 'object' }, ...extra })

const shapeLine = (shapeHash: string, at: string, tools: object[], sessionId = 's1') => ({
  type: 'api-request-shape',
  sessionId,
  shapeHash,
  timestamp: at,
  version: '2.1.352',
  shape: { system: [{ type: 'text', text: 'You are a CLI.' }, { type: 'text', text: 'cwd: /work' }], tools },
})

it('keeps every block once by its hash and the shape as the ordered list of them', () => {
  const rows = emptyShapeRows()
  noteShape(rows, shapeLine('h1', '2026-12-17T10:00:00.000Z', [tool('Bash'), tool('mcp__plugin_tasks_tasks__task_read', { defer_loading: true })]))
  const blocks = [...rows.promptBlocks.values()]
  expect(blocks.map((block) => [block.kind, block.name, block.deferred, block.chars])).toEqual([
    ['system', null, false, 'You are a CLI.'.length],
    ['system', null, false, 'cwd: /work'.length],
    ['tool', 'Bash', false, JSON.stringify(tool('Bash')).length],
    ['tool', 'mcp__plugin_tasks_tasks__task_read', true, JSON.stringify(tool('mcp__plugin_tasks_tasks__task_read', { defer_loading: true })).length],
  ])
  expect(blocks[0]!.text).toBe('You are a CLI.')
  expect(blocks[0]!.hash).toBe(blockHash('system', 'You are a CLI.'))
  expect([...rows.promptShapes.values()]).toEqual([
    { shapeHash: 'h1', version: '2.1.352', blocks: blocks.map((block) => block.hash), firstSeen: '2026-12-17T10:00:00.000Z' },
  ])
  expect([...rows.sessionShapes.values()]).toEqual([
    { sessionId: 's1', agentId: '', shapeHash: 'h1', firstSeen: '2026-12-17T10:00:00.000Z', lastSeen: '2026-12-17T10:00:00.000Z' },
  ])
})

it('adds only the new blocks of a second shape and widens the moments of one seen again', () => {
  const rows = emptyShapeRows()
  noteShape(rows, shapeLine('h1', '2026-12-17T10:00:00.000Z', [tool('Bash')]))
  noteShape(rows, shapeLine('h2', '2026-12-17T11:00:00.000Z', [tool('Bash'), tool('Read')]))
  noteShape(rows, shapeLine('h1', '2026-12-17T12:00:00.000Z', [tool('Bash')]))
  noteShape(rows, shapeLine('h1', '2026-12-17T09:00:00.000Z', [tool('Bash')]))
  expect(rows.promptBlocks.size).toBe(4)
  expect(rows.promptShapes.get('h1')!.firstSeen).toBe('2026-12-17T09:00:00.000Z')
  expect([...rows.sessionShapes.values()].map((row) => [row.shapeHash, row.firstSeen, row.lastSeen])).toEqual([
    ['h1', '2026-12-17T09:00:00.000Z', '2026-12-17T12:00:00.000Z'],
    ['h2', '2026-12-17T11:00:00.000Z', '2026-12-17T11:00:00.000Z'],
  ])
})

it('skips other lines and a shape without its hash, a session or a body', () => {
  const rows = emptyShapeRows()
  noteShape(rows, { type: 'user', sessionId: 's1' })
  noteShape(rows, { ...shapeLine('h1', '2026-12-17T10:00:00.000Z', []), shapeHash: undefined })
  noteShape(rows, { ...shapeLine('h1', '2026-12-17T10:00:00.000Z', []), sessionId: undefined })
  noteShape(rows, { ...shapeLine('h1', '2026-12-17T10:00:00.000Z', []), shape: 'nope' })
  expect(rows.promptBlocks.size + rows.promptShapes.size + rows.sessionShapes.size).toBe(0)
})

it('keeps a system block of another form as its JSON, and a shape without tools', () => {
  const rows = emptyShapeRows()
  noteShape(rows, { ...shapeLine('h1', '2026-12-17T10:00:00.000Z', []), shape: { system: [{ type: 'image', source: 'x' }] } })
  expect([...rows.promptBlocks.values()].map((block) => block.text)).toEqual([JSON.stringify({ type: 'image', source: 'x' })])
  expect(rows.promptShapes.get('h1')!.blocks).toHaveLength(1)
})
