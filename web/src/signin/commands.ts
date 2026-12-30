import type { AccountLogin } from '../../../src/account/model.js'
import type { Send } from '../layout/accountParts.js'
import type { Plan } from './plan.js'

// Only this folder sends a command that signs an account in (BTN-2599, `commands.test.ts`).

export type Command = [name: string, body: Record<string, unknown>]

const told = (method: string | undefined) => (method === undefined ? {} : { method })

/** A sign-in through the agent's CLI, or a folder placed at once: again in `folder`, else a new one, at the plan's place. */
export function signCommand({ machine }: Plan, agent: string, folder: string | undefined, method: string | undefined): Command {
  if (machine !== undefined) return ['machines/login', { machine: machine.machine, agent, ...(folder !== undefined && { account: folder }), ...told(method) }]
  if (folder !== undefined) return ['account/renew', { account: folder, ...told(method) }]
  return ['account/add', { agent, ...told(method) }]
}

/** A long token: `replace` puts it in the place of the folder's own, else it is of the hub's account `hubKey`. */
export function tokenCommand({ machine }: Plan, step: { folder?: string; hubKey?: string; replace?: true }, token: string): Command {
  const { folder, hubKey, replace } = step
  if (replace === true) {
    return machine === undefined ? ['account/key', { account: folder, key: token }] : ['machines/account/key', { machine: machine.machine, account: folder, key: token }]
  }
  if (machine === undefined) return ['account/token', { name: '', token, sameAs: hubKey }]
  return ['machines/token', { machine: machine.machine, ...(hubKey !== undefined ? { account: hubKey } : { folder }), token }]
}

/** The same token as `tokenCommand`'s, issued by the CLI where it goes and driven from the page (BTN-2562). */
export function issueCommand({ machine }: Plan, step: { folder?: string; hubKey?: string; replace?: true }): Command {
  const { folder, hubKey, replace } = step
  const place = replace === true ? { folder, replace } : undefined
  if (machine === undefined) return ['account/setupToken', place ?? { sameAs: hubKey }]
  return ['machines/setupToken', { machine: machine.machine, ...(place ?? (hubKey !== undefined ? { account: hubKey } : { folder })) }]
}

/** The command that starts a failed sign-in again: the same way for a new account, the renewal for an existing one. */
export function retryBody(login: AccountLogin): Command {
  if (login.token !== undefined) return ['account/setupToken', { ...login.token }]
  if (login.target !== null) return ['account/renew', { account: login.target, ...told(login.method) }]
  return ['account/add', { agent: login.agent, ...told(login.method) }]
}

/**
 * The sign-in steps' commands, made for the machine: they go to the hub, which hands them to that machine. "Try again"
 * of the steps renews the folder it signed in to or adds the same agent anew.
 */
export function machineSend(machine: string, send: Send): Send {
  return (name, body = {}) => {
    if (name === 'account/code') return send('machines/code', { machine, code: body.code })
    if (name === 'account/cancel') return send('machines/cancel', { machine })
    if (name === 'account/renew') return send('machines/login', { machine, account: body.account, ...(body.agent !== undefined && { agent: body.agent }), ...(body.method !== undefined && { method: body.method }) })
    if (name === 'account/add') return send('machines/login', { machine, ...body })
    if (name === 'account/setupToken') return send('machines/setupToken', { machine, ...body })
    if (name === 'account/tokenKeep') return send('machines/tokenKeep', { machine })
    return send(name, body)
  }
}
