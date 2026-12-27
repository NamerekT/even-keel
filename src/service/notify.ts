import type { ChatRef } from '../chats/model.js'
import { DEFAULT_LANGUAGE, projectLabel } from '../config.js'
import { NotifyActions, type IssuedAction } from '../notify/actions.js'
import type { ClassifyInput } from '../notify/classify.js'
import type { Closing, PushedRecord } from '../notify/closing.js'
import { notifyControl } from '../notify/control.js'
import { holdsOf, NO_HOLDS } from '../notify/holds.js'
import { channelKinds } from '../notify/kinds.js'
import type { NotifyView } from '../notify/model.js'
import { addOneway } from '../notify/oneway/kind.js'
import { telegramApi } from '../notify/telegram/api.js'
import { EMPTY_TELEGRAM_STORE, TelegramChannels, type TelegramStore } from '../notify/telegram/channels.js'
import { AppPushes } from '../notify/webpush/app.js'
import { PushDevices } from '../notify/webpush/devices.js'
import { Notifier, type HeldEvent } from '../notify/notifier.js'
import type { ServiceContext } from '../service.js'
import type { EvenKeelState } from '../state.js'
import { setStateValue, stateValue } from '../storage/service-state.js'

type NotifyContext = Pick<ServiceContext, 'db' | 'writes' | 'eventLog' | 'configStore' | 'answerSession' | 'machineLink' | 'stateChanged' | 'access'>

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
    answer: ({ project, task, sessionId, ask, answers, text, files, renew }) => {
      ctx.machineLink.apps.wrote(project, task)
      return ctx.answerSession(project, task, sessionId, ask, { from: 'page', answers, text, files }, renew)
    },
    switchTo: async (account) => ctx.machineLink.services.account.switchTo(account),
    event: (draft) => ctx.eventLog.add(draft),
    save: (list) => ctx.writes.add('the notification actions', setStateValue(ctx.db, 'notify.actions', list)),
  })
  const saveSecrets = () => ctx.writes.add('the notification secrets', setStateValue(ctx.db, 'notify.secrets', secrets))
  const language = () => ctx.configStore.current.language ?? DEFAULT_LANGUAGE
  const push = new PushDevices({
    settings: () => ctx.configStore.current.notifications,
    save: (settings) => ctx.configStore.saveNotifications(settings),
    secret: (channel) => secrets[channel],
    setSecret: (channel, secret) => {
      secrets[channel] = secret
      saveSecrets()
      ctx.stateChanged()
    },
    language,
  })
  const apps = new AppPushes((device) => push.has(device))
  const telegram = new TelegramChannels({
    settings: () => ctx.configStore.current.notifications,
    save: (settings) => ctx.configStore.saveNotifications(settings),
    secret: (channel) => secrets[channel],
    setSecret: (channel, secret) => {
      secrets[channel] = secret
      saveSecrets()
    },
    actions,
    sessions: () => input().sessions,
    askClosing: (task, ask): Closing | null => notifier.askClosing(task, ask),
    language,
    origin: () => pageOrigin(ctx),
    api: (token) => telegramApi(token),
    store: ((await stateValue(ctx.db, 'notify.telegram')) as TelegramStore | undefined) ?? EMPTY_TELEGRAM_STORE,
    persist: (store) => ctx.writes.add('the Telegram channels', setStateValue(ctx.db, 'notify.telegram', store)),
    health: (channel, error) => notifier.mark(channel, error),
    changed: () => ctx.stateChanged(),
    log: (line) => console.log(line),
  })
  const notifier = new Notifier(held, {
    kinds: channelKinds({ language, dropDevices: (channel, devices) => push.drop(channel, devices), toApp: (device, payload) => apps.send(device, payload), telegram: telegram.kind(), origin: () => pageOrigin(ctx) }),
    settings: () => ctx.configStore.current.notifications,
    language,
    label: (project) => projectLabel(ctx.configStore.current, project),
    projectOn: (project) => ctx.configStore.current.settings[project]?.notify !== false,
    input,
    holds: () => (seen === undefined ? NO_HOLDS : holdsOf(seen)),
    actions,
    secret: (channel) => secrets[channel],
    hold: (list) => ctx.writes.add('the held notifications', setStateValue(ctx.db, 'notify.held', list)),
    pushed: ((await stateValue(ctx.db, 'notify.pushed')) as PushedRecord[] | undefined) ?? [],
    keep: (list) => ctx.writes.add('the notifications to close', setStateValue(ctx.db, 'notify.pushed', list)),
    changed: () => ctx.stateChanged(),
    log: (line) => console.log(line),
  })
  ctx.eventLog.listen((entry) => notifier.entry(entry))
  setInterval(() => notifier.tick(), TICK_MS).unref()
  telegram.sync()
  const control = notifyControl({
    settings: () => ctx.configStore.current.notifications,
    save: (settings) => ctx.configStore.saveNotifications(settings),
    saveProject: (project, on) => ctx.configStore.saveNotifyProject(project, on),
    test: (channel) => notifier.test(channel),
    perform: (id, choice, via) => actions.perform(id, choice, via),
    forget: (channel) => {
      notifier.forget(channel)
      if (Object.hasOwn(secrets, channel)) {
        delete secrets[channel]
        saveSecrets()
      }
      telegram.forget(channel)
    },
    push,
    apps,
    telegram,
    oneway: (kind, fields) =>
      addOneway(
        {
          language,
          origin: () => pageOrigin(ctx),
          settings: () => ctx.configStore.current.notifications,
          save: (settings) => ctx.configStore.saveNotifications(settings),
          setSecret: (channel, secret) => {
            secrets[channel] = secret
            saveSecrets()
          },
          delivered: (channel) => notifier.mark(channel, null),
        },
        kind,
        fields,
      ),
    dismissed: (tag, device) => notifier.dismissed(tag, device),
    log: (line) => console.log(line),
  })
  return {
    notifier,
    control,
    /** What the page's state carries of the notifications. */
    view: (): NotifyView => ({ ...notifier.view(), push: push.view(), telegram: telegram.view() }),
    /**
     * The hub built the state anew, `chats` — the active project chats: called before the event log looks at it. The
     * notifier goes first: it withdraws the switches made moot, and Telegram's messages say why.
     */
    seen: (state: EvenKeelState, chats: readonly ChatRef[]) => {
      seen = state
      notifier.review(chats)
      telegram.review()
      // A channel added or removed by `config-import` gets or loses its bot's poll here.
      telegram.sync()
    },
  }
}

/**
 * The page's outside address for a message's links: an HTTPS one first. `null` — none seen yet, or the access desk is
 * not built yet (it comes after the notifications, and an entry may go out in between).
 */
function pageOrigin(ctx: NotifyContext): string | null {
  let origins: string[]
  try {
    origins = ctx.access.origins.list().map((each) => each.origin)
  } catch {
    return null
  }
  return origins.find((origin) => origin.startsWith('https://')) ?? origins[0] ?? null
}
