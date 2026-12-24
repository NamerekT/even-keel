import { enteredChain, useEnteredChain, type EnteredChain } from '../enteredChain.js'
import { t } from '../i18n/index.js'
import { Toast, ToastPresence, useToastTimer } from '../ui/Toast.js'

/** Shorter than `TOAST_MS`: it stands over the backlog's last rows, and the next task sent brings its own. */
export const ENTERED_MS = 6_000

/** On a narrow screen the backlog stays open over the chain (BTN-2257): the toast says where the task went and leads there. */
export function EnteredChainToast() {
  const entered = useEnteredChain()
  return <ToastPresence>{entered !== null && <EnteredToast key={entered.task} entered={entered} />}</ToastPresence>
}

function EnteredToast({ entered }: { entered: EnteredChain }) {
  const close = () => enteredChain.set(null)
  const timer = useToastTimer(ENTERED_MS, close)
  const show = () => {
    close()
    entered.show()
  }
  return (
    <Toast
      source="Even Keel"
      icon="/favicon.svg"
      title={t.chain.entered(entered.task, entered.place)}
      actions={[{ label: t.chain.enteredShow, onClick: show }]}
      close={{ label: t.common.close, onClick: close }}
      timer={timer}
    />
  )
}
