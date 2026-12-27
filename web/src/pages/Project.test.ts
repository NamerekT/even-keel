// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate, useParams, type NavigateFunction } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage, t } from '../i18n/index.js'
import { BasementSlot } from '../layout/Basement.js'
import { MachineFilterProvider } from '../layout/MachineFilter.js'
import { LiveProvider, useLive } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { Project } from './Project.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

describe('the page of a project that is gone (BTN-2633)', () => {
  it('says there is no such project after standing on one that exists', async () => {
    setLanguage('en')
    const source = createFakeSource('?delay=0')
    let navigate: NavigateFunction = () => {}
    function Page() {
      navigate = useNavigate()
      const { state } = useLive()
      const project = useParams().id!
      return state === null ? null : createElement(Project, { state, project })
    }
    const host = document.body.appendChild(document.createElement('div'))
    // The "no such project" scene is drawn under `main`, into this slot.
    const basement = document.body.appendChild(document.createElement('div'))
    const routes = createElement(Routes, null, createElement(Route, { path: '/p/:id', element: createElement(Page) }))
    const app = createElement(LiveProvider, { source, children: createElement(MachineFilterProvider, null, createElement(BasementSlot.Provider, { value: basement }, routes)) })
    const errors: unknown[] = []
    root = createRoot(host, { onUncaughtError: (error) => errors.push(error) })
    const existing = source.snapshot().state!.projects[0]!
    await act(async () => root!.render(createElement(MemoryRouter, { initialEntries: [`/p/${existing}`] }, app)))
    expect(host.querySelector('.project__title')).not.toBeNull()

    await act(async () => navigate('/p/missing'))

    expect(errors).toEqual([])
    expect(basement.textContent).toContain(t.notFound.project('missing'))
  })
})
