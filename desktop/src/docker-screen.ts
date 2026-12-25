import { MACHINES_PORT, PAGE_PORT } from './compose.js'
import { MOST_MACHINES, type DockerView } from './docker.js'
import { blankScreen, stepsOf, type SetupButton, type SetupScreen } from './setup-screen.js'
import type { Texts } from './texts.js'

/** What a press does on the screens of a hub in Docker; `site` — the download page of Docker Desktop, `file` — the one with the key. */
export type DockerAct = 'begin' | 'site' | 'alone' | 'machines' | 'fewer' | 'more' | 'folder' | 'install' | 'existing' | 'retry' | 'open' | 'file' | 'back'

type Screen = SetupScreen<DockerAct>

export function dockerScreenOf(view: DockerView, texts: Texts): Screen {
  const { docker, setup } = texts
  const screen = (title: string, hint: string | null, buttons: SetupButton<DockerAct>[], rest: Partial<Screen> = {}): Screen => ({ ...blankScreen(texts), title, hint, buttons, ...rest })
  const back: SetupButton<DockerAct> = { label: texts.back, act: 'back' }
  const again: SetupButton<DockerAct> = { label: setup.again, act: 'begin' }
  switch (view.at) {
    case 'checking':
      return screen(setup.checking, null, [])
    case 'docker':
      return screen(...docker.trouble[view.why], [...(view.why === 'none' ? [{ label: docker.site, act: 'site' as const }] : []), again, back])
    case 'options': {
      const { machines, folder, ports } = view
      const form: Screen['form'] = {
        choices: [
          { label: docker.alone, hint: docker.aloneHint, act: 'alone', on: machines === 0 },
          { label: docker.withMachines, hint: docker.withMachinesHint, act: 'machines', on: machines > 0 },
        ],
        count: machines === 0 ? null : { label: docker.machines, hint: docker.machinesHint, value: machines, less: machines > 1, more: machines < MOST_MACHINES, lessLabel: docker.fewer, moreLabel: docker.more },
        folder: { label: docker.folder, hint: docker.folderHint, path: folder, change: docker.change },
        notes: [
          ...(ports.page === PAGE_PORT ? [] : [docker.pagePort(PAGE_PORT, ports.page)]),
          ...(ports.machines === MACHINES_PORT ? [] : [docker.machinesPort(MACHINES_PORT, ports.machines)]),
        ],
      }
      return screen(docker.optionsTitle, null, [{ label: docker.install, act: 'install' }, back], { form })
    }
    case 'existing': {
      const start: SetupButton<DockerAct>[] = view.hub ? [{ label: docker.startExisting, act: 'existing' }] : []
      return screen(docker.existingTitle, view.hub ? docker.existingHub : docker.existingOther, [...start, { label: docker.otherFolder, act: 'folder' }, back], { path: view.folder })
    }
    case 'steps': {
      const { steps, failure, output } = view
      // Without the download there is nothing to set up: it only starts what the folder has.
      const [title, hint] = steps.includes('image') ? [docker.title, docker.wait] : [setup.opening, setup.openingHint]
      const buttons: SetupButton<DockerAct>[] = failure === null ? [] : [{ label: texts.retry, act: 'retry' }, back]
      return screen(title, failure === null ? hint : null, buttons, { steps: stepsOf(view, docker.steps), failure: failure === null ? null : docker.failure[failure], output })
    }
    case 'done': {
      const file: SetupButton<DockerAct>[] = view.env === null ? [] : [{ label: docker.showFile, act: 'file' }]
      return screen(docker.doneTitle, view.env === null ? docker.doneNoFile : docker.doneHint, [{ label: texts.open, act: 'open' }, ...file], { path: view.env })
    }
  }
}
