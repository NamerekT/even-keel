import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { t } from '../i18n/index.js'
import { ChecksList } from './ChatChecks.js'
import type { CheckRun } from './checkRuns.js'

const render = (shown: string[]) => {
  const run: CheckRun = { tool: 'a', at: '2026-01-01T10:00:00.000Z', command: 'cat > a.html <<E; the whole script', shown, kind: 'test', outcome: 'passed', took: 5_000 }
  return renderToStaticMarkup(createElement(ChecksList, { blocks: [{ kind: 'test', runs: [run], last: run }], usual: { [run.command]: 40 }, onCall: () => {} }))
}

it('names the runs instead of the script, in the card, the tip and the dot, and keeps the usual time of the whole command (BTN-2506)', () => {
  const html = render(['npm test', 'npx vitest run b'])
  expect(html).not.toContain('the whole script')
  expect(html).toContain('aria-label="npm test, npx vitest run b, ')
  expect(html).toContain('role="meter"')
  expect(html).not.toContain('chat-check__run-rest')
})

it('counts the runs past the fourth, so the tip fits the screen (BTN-2506)', () => {
  const html = render(['run 1', 'run 2', 'run 3', 'run 4', 'run 5', 'run 6'])
  expect(html).toContain('<span class="chat-check__run">run 4</span>')
  expect(html).not.toContain('<span class="chat-check__run">run 5</span>')
  expect(html).toContain(`<span class="chat-check__run-rest">${t.session.chat.checks.moreRuns(2)}</span>`)
})
