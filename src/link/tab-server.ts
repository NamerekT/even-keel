import type { IncomingMessage, ServerResponse } from 'node:http'
import { recordReader, type RecordHead } from '../browser/live.js'
import type { HubEnd } from './hub.js'
import { HEARTBEAT_MS, TAB_CHANNEL_HEADER, type TabLine } from './protocol.js'
import type { TabDoor } from './tab-door.js'

/** Input the machine does not take from its stream past this is a way that stands still: the channel ends. */
const MAX_WAITING_BYTES = 1024 * 1024

const textOf = (line: TabLine): string => `event: ${line.kind}\ndata: ${JSON.stringify(line)}\n\n`

/** The long answer to a machine that opens a watched tab's channel: a person's input goes down it. `false` — nobody waits for it. */
export async function tabStream(
  { hub, tabs, heartbeatMs = HEARTBEAT_MS }: { hub: Pick<HubEnd, 'connectedAs'>; tabs: TabDoor; heartbeatMs?: number },
  channel: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const { authorization = '' } = request.headers
  const machine = await hub.connectedAs(authorization)
  if (machine === undefined || response.destroyed) return false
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
export function frameChannel(tabs: TabDoor | undefined, request: IncomingMessage): string | undefined {
  const channel = request.headers[TAB_CHANNEL_HEADER]
  return typeof channel === 'string' && tabs?.takes(channel, request.headers.authorization) === true ? channel : undefined
}

/** Takes a frame or the tab's end; answers when the next one may come. `undefined` — the body is not one record. */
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
  return head.info === undefined ? undefined : tabs.frame(channel, { info: head.info, jpeg })
}
