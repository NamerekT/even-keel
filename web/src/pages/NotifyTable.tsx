import { Fragment } from 'react'
import { NOTIFY_EVENT_KINDS, NOTIFY_EVENTS, NOTIFY_GROUPS, type NotifyChannel, type NotifyEventKind } from '../../../src/notify/model.js'
import { say } from '../i18n/index.js'
import { notifyTexts } from '../i18n/notify-texts.js'
import { useCommand } from '../live/useCommand.js'
import { UndoIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { channelIcon } from './notifyKinds.js'
import { Section, Switch } from './settingsParts.js'

/** The events in the table's order with the channel's change applied. */
const eventsWith = (channel: NotifyChannel, kind: NotifyEventKind, on: boolean) => NOTIFY_EVENT_KINDS.filter((each) => (each === kind ? on : channel.events.includes(each)))

/**
 * "What and where": a row per event, grouped, a column per channel. The row "All events of the channel" turns a column
 * on or off at once; a column partly on shows its switch halfway.
 */
export function NotifyTable({ channels }: { channels: readonly NotifyChannel[] }) {
  const text = notifyTexts()
  const { send, sending, failure } = useCommand()
  const set = (channel: NotifyChannel, events: readonly NotifyEventKind[]) => void send('notify/events', { channel: channel.id, events })
  const whole = (channel: NotifyChannel) => (channel.events.length === 0 ? false : channel.events.length === NOTIFY_EVENT_KINDS.length ? true : 'mixed')
  const label = (kind: NotifyEventKind) => {
    const tip = (text.eventTips as Partial<Record<NotifyEventKind, string>>)[kind]
    return tip === undefined ? (
      text.events[kind]
    ) : (
      <Tipped className="notify-table__tipped" tip={tip} inline focusable>
        {text.events[kind]}
      </Tipped>
    )
  }
  return (
    <Section title={text.table} hint={text.tableHint}>
      <div className="notify-table__scroll">
        <table className="notify-table">
          <thead>
            <tr>
              <th scope="col" className="notify-table__event">
                {text.event}
              </th>
              <td className="notify-table__action" />
              {channels.map((channel) => (
                <th key={channel.id} scope="col" className="notify-table__channel">
                  <span className="notify-table__channel-icon">{channelIcon(channel.kind)}</span>
                  <span className="notify-table__channel-name">{channel.name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="notify-table__all">
              <th scope="row" className="notify-table__event">
                <span className="notify-table__all-name">{text.all}</span>
                <span className="notify-table__all-sub">{text.allHint}</span>
              </th>
              <td className="notify-table__action" />
              {channels.map((channel) => (
                <td key={channel.id} className="notify-table__cell">
                  <Switch checked={whole(channel)} disabled={sending} label={text.allOf(channel.name)} onChange={(on) => set(channel, on ? NOTIFY_EVENT_KINDS : [])} />
                </td>
              ))}
            </tr>
            {NOTIFY_GROUPS.map((group) => (
              <Fragment key={group}>
                <tr className="notify-table__group">
                  <th scope="rowgroup" colSpan={channels.length + 2}>
                    {text.groups[group]}
                  </th>
                </tr>
                {NOTIFY_EVENT_KINDS.filter((kind) => NOTIFY_EVENTS[kind].group === group).map((kind) => (
                  <tr key={kind} className="notify-table__row">
                    <th scope="row" className="notify-table__event">
                      {label(kind)}
                    </th>
                    <td className="notify-table__action">{NOTIFY_EVENTS[kind].action && <UndoIcon />}</td>
                    {channels.map((channel) => (
                      <td key={channel.id} className="notify-table__cell">
                        <input
                          type="checkbox"
                          aria-label={text.cell(text.events[kind], channel.name)}
                          checked={channel.events.includes(kind)}
                          disabled={sending}
                          onChange={(event) => set(channel, eventsWith(channel, kind, event.target.checked))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="notify-table__legend">
        <UndoIcon />
        {text.action}
      </p>
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </Section>
  )
}
