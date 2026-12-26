import { t } from '../i18n/index.js'
import { promptCopied, usePromptCopied } from '../promptCopied.js'
import { Toast, ToastPresence, useToastTimer } from '../ui/Toast.js'

/** Long enough to find where a new chat starts. */
const COPIED_MS = 12_000

/** What to do with the prompt just copied: the person starts the chat (BTN-2522). */
export function PromptCopiedToast() {
  const copied = usePromptCopied()
  return <ToastPresence>{copied !== 0 && <CopiedToast key={copied} />}</ToastPresence>
}

function CopiedToast() {
  const timer = useToastTimer(COPIED_MS, promptCopied.hide)
  const { title, body } = t.leaks.window.copied
  return <Toast source="Even Keel" icon="/favicon.svg" title={title} body={body} close={{ label: t.common.close, onClick: promptCopied.hide }} timer={timer} />
}
