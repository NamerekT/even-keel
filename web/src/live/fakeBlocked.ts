import { notice, type Notice } from '../../../src/notice/notice.js'

/**
 * `?blocked=` — the page of a service that started nothing (BTN-2019): `rolledBack` after a failed update of a package,
 * `rolledBackCheckout` the same of a checkout, `newer` with no update to name, `newerCheckout` a checkout without a command,
 * `damaged` any other refusal; `server` the state database's Postgres refusing the password with its form under the
 * banner (BTN-2163), `serverBack` the same with the way back to the folder.
 */
export function fakeBlocked(kind: string): Notice {
  switch (kind) {
    case 'server':
    case 'serverBack':
      return notice('storage.serverRefused', { server: 'db.example.com:5432/even_keel' })
    case 'rolledBack':
      return notice('storage.newerRolledBack', { from: '0.4.2', to: '0.4.3', command: 'even-keel update 0.4.3', checkout: false })
    case 'rolledBackCheckout':
      return notice('storage.newerRolledBack', { from: '0.4.2', to: '0.4.3', command: 'git checkout v0.4.3\nnpm ci\nnpm run build', checkout: true })
    case 'newerCheckout':
      return notice('storage.newerShown', { version: 42, known: 41, checkout: true })
    case 'damaged':
      return notice('storage.damaged', { file: '/home/john/.local/share/even-keel/state/chain.json' })
    default:
      return notice('storage.newerShown', { version: 42, known: 41, command: 'even-keel update', checkout: false })
  }
}
