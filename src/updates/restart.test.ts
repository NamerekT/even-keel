import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runPlan, type UpdatePlan } from './runner.js'

const BEFORE = '2026-10-22T09:00:00.000Z'

let root: string
let server: Server

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'restart-'))
  // The service after its restart: a later start, the version the build on disk has.
  server = createServer((_, response) => response.end(JSON.stringify({ startedAt: '2026-10-22T09:05:00.000Z', updates: { current: '0.2.0' } })))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
})

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve))
  rmSync(root, { recursive: true, force: true })
})

// The page offers a restart when the build on disk is newer than the running service (BTN-2275).
it('takes any version for the answer of a restarted service: the build on disk may be a newer one', async () => {
  const nothing = [process.execPath, '-e', '0']
  const from = { version: '0.1.0', commit: 'a1b2c3d', branch: 'main', tag: null, storage: null }
  const plan: UpdatePlan = {
    mode: 'restart', install: null, root, home: root, from,
    target: { version: '0.1.0', tag: 'a1b2c3d' },
    service: { stop: nothing, start: nothing },
    state: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/state`,
    startedAt: BEFORE, settleMs: 0, answerMs: 5_000, steadyMs: 1,
    log: join(root, 'update.log'), result: join(root, 'update.json'),
  }
  expect((await runPlan(plan)).failed).toBeNull()
})
