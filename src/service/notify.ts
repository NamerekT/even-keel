import { DEFAULT_LANGUAGE, projectLabel } from '../config.js'
import { NotifyActions, type IssuedAction } from '../notify/actions.js'
import type { ClassifyInput } from '../notify/classify.js'
import { notifyControl } from '../notify/control.js'
import { Notifier, type HeldEvent } from '../notify/notifier.js'
import type { ServiceContext } from '../service.js'
import type { EvenKeelState } from '../state.js'
import { setStateValue, stateValue } from '../storage/service-state.js'

type NotifyContext = Pick<ServiceContext, 'db' | 'writes' | 'eventLog' | 'configStore' | 'answerSession' | 'machineLink' | 'stateChanged'>

/** The held events are checked against the quiet hours this often: their digest goes within a minute of their end. */
const TICK_MS = 60_000

/**
 * Notifications to outside channels (BTN-123, `docs/notify.md`): the notifier listens to the event log, its held
 * events, issued actions and channels' secrets are kept in `service_state`. Built right after the config store; every
 * other part of the service is reached only inside the callbacks, so it may come later.
 */
export async function wireNotify(ctx: NotifyContext) {
  const held = ((await stateValue(ctx.db, 'notify.held')) as HeldEvent[] | undefined) ?? []
  const issued = ((await stateValue(ctx.db, 'notify.actions')) as IssuedAction[] | undefined) ?? []
  const secrets = ((await stateValue(ctx.db, 'notify.secrets')) as Record<string, unknown> | undefined) ?? {}
  /** The state the hub last built: what the entries are read against (the question asked, the accounts, the fixes). */
  let seen: EvenKeelState | undefined
  const input = (): ClassifyInput => ({ sessions: seen?.sessions ?? [], fixes: seen?.fixes ?? {}, account: seen?.account ?? { accounts: [] } as unknown as ClassifyInput['account'] })
  const actions = new NotifyActions(issued, {
    input,
    answer: ({ project, task, sessionId, ask, answers, text, files, renew }) => ctx.answerSession(project, task, sessionId, ask, { from: 'page', answers, text, files }, renew),
    switchTo: async (account) => ctx.machineLink.services.account.switchTo(account),
    event: (draft) => ctx.eventLog.add(draft),
    save: (list) => ctx.writes.add('the notification actions', setStateValue(ctx.db, 'notify.actions', list)),
  })
  const notifier = new Notifier(held, {
    settings: () => ctx.configStore.current.notifications,
    language: () => ctx.configStore.current.language ?? DEFAULT_LANGUAGE,
    label: (project) => projectLabel(ctx.configStore.current, project),
    projectOn: (project) => ctx.configStore.current.settings[project]?.notify !== false,
    input,
    actions,
    secret: (channel) => secrets[channel],
    hold: (list) => ctx.writes.add('the held notifications', setStateValue(ctx.db, 'notify.held', list)),
    changed: () => ctx.stateChanged(),
    log: (line) => console.log(line),
  })
  ctx.eventLog.listen((entry) => notifier.entry(entry))
  setInterval(() => notifier.tick(), TICK_MS).unref()
  const control = notifyControl({
    settings: () => ctx.configStore.current.notifications,
    save: (settings) => ctx.configStore.saveNotifications(settings),
    saveProject: (project, on) => ctx.configStore.saveNotifyProject(project, on),
    test: (channel) => notifier.test(channel),
    perform: (id, choice, via) => actions.perform(id, choice, via),
    forget: (channel) => {
      notifier.forget(channel)
      if (!Object.hasOwn(secrets, channel)) return
      delete secrets[channel]
      ctx.writes.add('the notification secrets', setStateValue(ctx.db, 'notify.secrets', secrets))
    },
    log: (line) => console.log(line),
  })
  return {
    notifier,
    control,
    /** The hub built the state anew: called before the event log looks at it. */
    seen: (state: EvenKeelState) => {
      seen = state
    },
  }
}
