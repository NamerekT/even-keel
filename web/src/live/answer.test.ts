import { expect, it } from 'vitest'
import { noticeOf } from '../../../src/notice/notice.js'
import { answerFailure, reach } from './answer.js'

it('reads the service’s own refusal as its notice', () => {
  const failure = answerFailure('/api/chats/send', 409, { notice: { code: 'chats.starting', params: {} } })
  expect(noticeOf(failure)).toEqual({ code: 'chats.starting', params: {} })
})

it.each([502, 503, 504])('takes a bare %i of a proxy for a service that did not answer, not raw text (BTN-1847)', (status) => {
  expect(noticeOf(answerFailure('/api/chats/send', status, null))).toEqual({ code: 'request.noAnswer', params: {} })
})

it('says that a proxy refused an upload for a bare 413, not the address (BTN-2774)', () => {
  expect(noticeOf(answerFailure('/api/builtin/attach?task=ABC-1&name=a.bin', 413, null))).toEqual({ code: 'request.proxyTooLarge', params: {} })
})

it('keeps the path and status of any other bare failure', () => {
  expect(noticeOf(answerFailure('/api/chats/send', 500, null))).toEqual({ code: 'text', params: { text: '/api/chats/send answered 500' } })
})

it('takes a request that found no connection for a service that did not answer', async () => {
  const lost = () => Promise.reject(new TypeError('Failed to fetch'))
  await expect(reach('/api/chats/send', {}, lost)).rejects.toMatchObject({ notice: { code: 'request.noAnswer' } })
})

it('passes an aborted request on as it is', async () => {
  const aborted = new DOMException('aborted', 'AbortError')
  await expect(reach('/api/chats/send', {}, () => Promise.reject(aborted))).rejects.toBe(aborted)
})
