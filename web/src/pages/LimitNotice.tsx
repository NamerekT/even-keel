import { FoldPresence } from '../ui/Fold.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import type { SessionView } from '../../../src/state.js'
import { accountName, accountOf, agentLabel, folderAccount } from '../accountName.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { taskProject } from '../state.js'
import { Band } from '../ui/blocks.js'
import { ButtonWithTip } from '../ui/ButtonWithTip.js'
import { sessionFolder } from './ChatStatus.js'
import { FixButton } from './FixButtons.js'
import { limitMessage, type LimitRefusal } from './limitMessages.js'
import './limitNotice.css'

export function LimitNotice({ session, hold, refusal, active = true }: { session: SessionView; hold: LimitHold | null; refusal: LimitRefusal | null; active?: boolean }) {
  const { state } = useLive()
  const now = useNow(1_000)
  const accounts = state?.account.accounts ?? []
  const latest = limitMessage(hold, now, session, accounts, refusal)
  const folder = sessionFolder(state, session.account, session)
  const entry = session.account === null ? undefined : accountOf(state?.account, session.account, session.agent)
  const name = folder !== undefined ? folderAccount(state, folder).name
    : entry === undefined ? session.account ?? agentLabel(session.agent) : accountName(entry, accounts)
  const transient = session.apiErrorKind === 'transient'
  return (
    <FoldPresence>{active && latest !== undefined ? <Band
      tone={transient ? 'warn' : 'error'}
      className="limit-notice"
    >
      <p className="limit-notice__latest">{latest.text}</p>
      {!transient && (
        <ButtonWithTip
          className="limit-notice__action"
          action={<FixButton project={taskProject(state, session.task)} fix={{ to: 'project', tab: 'sessions' }} />}
          label={t.session.limitGuide}
          tip={<><span className="tip__head">{t.session.limitGuide}</span><span>{t.session.limitAccount(agentLabel(session.agent), name)}</span></>}
        />
      )}
    </Band> : null}</FoldPresence>
  )
}
