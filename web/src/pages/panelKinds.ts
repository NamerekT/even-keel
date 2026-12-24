/** The kinds of tab the chat's side panel has (BTN-2221); a kind's own component is told of here and nowhere else. */
import { FileTab } from './FileTab.js'
import { LiveTab } from './LiveTab.js'
import { MediaTab } from './MediaTab.js'
import { tabViews } from './useChatPanel.js'

tabViews.page = LiveTab
tabViews.file = FileTab
tabViews.media = MediaTab
