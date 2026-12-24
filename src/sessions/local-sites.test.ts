import { expect, it } from 'vitest'
import { callEnd } from './checks.js'
import { localSites } from './local-sites.js'

it('finds the sites of this computer without their paths, each once, the last named last', () => {
  expect(localSites('Open http://localhost:5173/cart, or [here](https://127.0.0.1:8443). IPv6: http://[::1]:3000. Again HTTP://LocalHost:5173.')).toEqual([
    'https://127.0.0.1:8443',
    'http://[::1]:3000',
    'http://localhost:5173',
  ])
})

it('reads an address whose port the dev server prints in bold', () => {
  expect(localSites('  \u001b[32m➜\u001b[39m  Local:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m')).toEqual(['http://localhost:5173'])
})

it('takes neither an ordinary link, nor a name without a port, nor a port that is none', () => {
  expect(localSites('https://example.com:8080 http://localhost/ localhost:3000 http://localhost:<port> http://localhost:99999 http://localhost:123456 http://localhost.example.com:80')).toEqual([])
})

it('keeps the last five of many', () => {
  expect(localSites([1, 2, 3, 4, 5, 6, 7].map((port) => `http://localhost:${port}`).join(' '))).toEqual([3, 4, 5, 6, 7].map((port) => `http://localhost:${port}`))
})

it('puts the sites of a command\'s output on its end, a check or not', () => {
  expect(callEnd('node server.js', false, 'Listening on http://localhost:3000')).toEqual({ failed: false, sites: ['http://localhost:3000'] })
  expect(callEnd('npm run dev', false, 'Local: http://localhost:5173/')).toMatchObject({ failed: false, tail: 'Local: http://localhost:5173/', sites: ['http://localhost:5173'] })
  expect(callEnd('ls', false, 'readme.md')).toEqual({ failed: false })
})
