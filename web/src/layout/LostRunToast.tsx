import { useNavigate } from 'react-router'
import { say, t } from '../i18n/index.js'
import { lostRun, useLostRun, type LostRun } from '../lostRun.js'
import { projectPath } from '../state.js'
import { Toast, ToastPresence, useToastTimer } from '../ui/Toast.js'
import { TOAST_MS } from './EventToasts.js'

/** A launch picked on a card that closed before it was saved (BTN-2511): why, and the way back to the task. */
export function LostRunToast() {
  const lost = useLostRun()
  return <ToastPresence>{lost !== null && <LostToast key={lost.task} lost={lost} />}</ToastPresence>
}

function LostToast({ lost }: { lost: LostRun }) {
  const navigate = useNavigate()
  const close = () => lostRun.set(null)
  const timer = useToastTimer(TOAST_MS, close)
  const open = () => {
    close()
    navigate({ pathname: projectPath(lost.project), search: `?task=${encodeURIComponent(lost.task)}` })
  }
  return (
    <Toast
      source="Even Keel"
      icon="/favicon.svg"
      title={t.card.run.lost(lost.task)}
      body={say(lost.notice)}
      actions={[{ label: t.card.run.lostOpen, onClick: open }]}
      close={{ label: t.common.close, onClick: close }}
      timer={timer}
    />
  )
}
