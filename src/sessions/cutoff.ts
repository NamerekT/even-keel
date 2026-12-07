/**
 * What "Continue" sends a session whose turn broke off (`SessionView.cutOff`, BTN-1966), as a chat message would: the
 * model reads it, so it is English whatever the page's language.
 */
export const CUT_OFF_REPLY = 'Your last turn broke off midway: a restart of Even Keel ended its process. Check what it left done, then go on with the task.'

/** `CUT_OFF_REPLY` of a project chat's window (EKR-192): a chat has no task, it answers the user's last message. */
export const CHAT_CUT_OFF_REPLY = 'Your last turn broke off midway: a restart of Even Keel ended its process. Check what it left done, then finish answering my last message.'
