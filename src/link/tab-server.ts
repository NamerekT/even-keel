import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { recordReader, type RecordHead } from '../browser/live.js'
import type { HubEnd } from './hub.js'
import { HEARTBEAT_MS, TAB_CHANNEL_HEADER, TAB_FILE_HEADER, type TabLine } from './protocol.js'
import type { TabDoor } from './tab-door.js'

/** Input the machine does not take from its stream past this is a way that stands still: the channel ends. */
const MAX_WAITING_BYTES = 1024 * 1024

const textOf = (line: TabLine): string => `event: ${line.kind}\ndata: ${JSON.stringify(line)}\n\n`

/** The long answer to a machine that opens a watched tab's channel, as `holdTab`. */
export async function tabStream(
  { hub, tabs, heartbeatMs }: { hub: Pick<HubEnd, 'connectedAs'>; tabs: TabDoor; heartbeatMs?: number },
  channel: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const { authorization = '' } = request.headers
  const machine = await hub.connectedAs(authorization)
  return machine !== undefined && holdTab(tabs, channel, { machine, authorization }, response, heartbeatMs)
}

/** The long answer to whoever shows the tab, known already: a person's input goes down it. `false` — nobody waits for it. */
export function holdTab(tabs: TabDoor, channel: string, { machine, authorization }: { machine: string; authorization: string }, response: ServerResponse, heartbeatMs: number = HEARTBEAT_MS): boolean {
  if (response.destroyed) return false
  const send = (line: TabLine) => {
    if (response.writableEnded || response.destroyed) return
    response.write(textOf(line))
    if (response.writableLength > MAX_WAITING_BYTES) response.destroy()
  }
  const lost = tabs.stream(channel, machine, { authorization, send, close: () => void response.end() })
  if (lost === undefined) return false
  const ping = setInterval(() => send({ kind: 'ping' }), heartbeatMs)
  response.once('close', () => {
    clearInterval(ping)
    lost()
  })
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  })
  response.flushHeaders()
  response.socket?.setNoDelay(true)
  return true
}

/** The channel a frame's post names; `undefined` — not one that waits for frames under this `Authorization`, and its body is not read. */
export function frameChannel(tabs: TabDoor | undefined, request: IncomingMessage, authorization: string | undefined = request.headers.authorization): string | undefined {
  const channel = request.headers[TAB_CHANNEL_HEADER]
  return typeof channel === 'string' && tabs?.takes(channel, authorization) === true ? channel : undefined
}

/** Takes a frame, what the machine says of the tab's files, or the tab's end; answers when the next one may come. `undefined` — the body is not one record. */
export async function tabFrame(tabs: TabDoor, channel: string, body: Buffer): Promise<boolean | undefined> {
  const records: Array<{ head: RecordHead; jpeg: Uint8Array }> = []
  try {
    recordReader((head, jpeg) => void records.push({ head, jpeg }))(body)
  } catch {
    return undefined
  }
  if (records.length !== 1) return undefined
  const { head, jpeg } = records[0]!
  if (head.end !== undefined) {
    tabs.ended(channel, head.end)
    return true
  }
  if (head.files !== undefined) return tabs.files(channel, head.files)
  if (head.page !== undefined) return tabs.page(channel, head.page)
  if (head.place !== undefined) return tabs.place(channel, head.place, jpeg)
  if (head.sound === true) return tabs.sound(channel, jpeg)
  if (head.mirror !== undefined) return tabs.mirror(channel, head.mirror === null ? null : { ...head.mirror, body: jpeg })
  if (head.video === null) return head.n === undefined ? undefined : tabs.video(channel, head.n, null)
  if (head.video !== undefined) return head.n === undefined || head.info === undefined ? undefined : tabs.video(channel, head.n, { ...head.video, info: head.info, body: jpeg })
  if (head.asset !== undefined) return tabs.asset(channel, head.asset, jpeg)
  if (head.done !== undefined) return tabs.done(channel, head.done)
  return head.info === undefined ? undefined : tabs.frame(channel, { info: head.info, jpeg })
}

/** Gives the machine the bytes of the upload its request names, as they come from the page; `false` — none waits by that id. */
export async function tabFile(tabs: TabDoor, channel: string, request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const id = request.headers[TAB_FILE_HEADER]
  const body = typeof id === 'string' ? tabs.body(channel, id) : undefined
  if (body === undefined) return false
  response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.size, 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
  // Broken off, it is short of its length: the machine takes it for no file.
  await pipeline(body.bytes, response).catch(() => response.destroy())
  return true
}
