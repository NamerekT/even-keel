import { describe, expect, it } from 'vitest'
import { englishOf, noticeOf } from '../notice/notice.js'
import { connectServer, jsonByText, serverName, ServerWaitError, stateDbSettings } from './postgres-client.js'
import { lostNotice } from './postgres-read.js'

const SET = { EVEN_KEEL_DB_HOST: 'db.example.com', EVEN_KEEL_DB_NAME: 'even_keel', EVEN_KEEL_DB_PASSWORD: 'fake' }

describe('the settings of the state database in a Postgres', () => {
  it('keeps the state in the folder without a host, whatever else is set', () => {
    expect(stateDbSettings({})).toBeNull()
    expect(stateDbSettings({ ...SET, EVEN_KEEL_DB_HOST: ' ' })).toBeNull()
  })

  it('takes the port and the user by default', () => {
    expect(stateDbSettings(SET)).toEqual({ host: 'db.example.com', port: 5432, database: 'even_keel', user: 'even_keel', password: 'fake' })
    expect(stateDbSettings({ ...SET, EVEN_KEEL_DB_PORT: '6000', EVEN_KEEL_DB_USER: 'hub' })).toMatchObject({ port: 6000, user: 'hub' })
  })

  it('names every variable that is missing or wrong, in one refusal that does not pass by itself', () => {
    const refused = (env: NodeJS.ProcessEnv) => {
      try {
        stateDbSettings(env)
      } catch (error) {
        expect(error).not.toBeInstanceOf(ServerWaitError)
        return noticeOf(error)
      }
      throw new Error('was not refused')
    }
    expect(refused({ EVEN_KEEL_DB_HOST: 'db', EVEN_KEEL_DB_PORT: '70000' })).toEqual({
      code: 'storage.serverSettings',
      params: { names: 'EVEN_KEEL_DB_NAME, EVEN_KEEL_DB_PASSWORD, EVEN_KEEL_DB_PORT' },
    })
    expect(refused({ ...SET, EVEN_KEEL_DB_PORT: 'abc' })).toMatchObject({ params: { names: 'EVEN_KEEL_DB_PORT' } })
  })

  it('names the database without the user and the password', () => {
    expect(serverName(stateDbSettings(SET)!)).toBe('db.example.com:5432/even_keel')
    expect(serverName({ ...stateDbSettings(SET)!, host: '::1' })).toBe('[::1]:5432/even_keel')
  })

  it('tells the page of a lost connection only while it is lost', () => {
    expect(lostNotice(undefined)).toBeNull()
    expect(lostNotice({ server: 'db.example.com:5432/even_keel', lostAt: null })).toBeNull()
    expect(lostNotice({ server: 'db.example.com:5432/even_keel', lostAt: '2026-12-17T10:00:00.000Z' }))
      .toEqual({ code: 'storage.serverLost', params: { server: 'db.example.com:5432/even_keel' } })
  })

  it('tells a json parameter from an array by the text, and says when the text does not tell', () => {
    expect(jsonByText('select $1::jsonb', 1)).toBe(true)
    expect(jsonByText('select $1 :: JSON, $1::jsonb', 1)).toBe(true)
    expect(jsonByText('select unnest($1::text[]), $2::jsonb[]', 1)).toBe(false)
    expect(jsonByText('select unnest($1::text[]), $2::jsonb[]', 2)).toBe(false)
    expect(jsonByText('where id = any($1) or other = ANY ( $1 )', 1)).toBe(false)
    expect(jsonByText('where id = any($12) and body = $1', 1)).toBeUndefined()
    expect(jsonByText('where id = any($1) or body = $1', 1)).toBeUndefined()
    expect(jsonByText('insert into t values ($1)', 1)).toBeUndefined()
    expect(jsonByText('select $1::pg_catalog.jsonb', 1)).toBeUndefined()
    expect(jsonByText('select 1', 1)).toBeUndefined()
  })

  it('waits for a server that does not answer', async () => {
    const error = await connectServer({ host: '127.0.0.1', port: 1, database: 'x', user: 'x', password: 'secret-word' }, 'test').catch((failed: unknown) => failed)
    expect(error).toBeInstanceOf(ServerWaitError)
    expect(noticeOf(error)).toEqual({ code: 'storage.serverUnreachable', params: { server: '127.0.0.1:1/x' } })
    expect(englishOf(noticeOf(error))).not.toContain('secret-word')
  })
})
