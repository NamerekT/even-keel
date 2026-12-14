import { CLAUDE } from '../claude/name.js'
import type { ToolSpec } from './tools.js'

// Apart from the call itself (`ask-user.ts`): the page's type check follows the imports of `tools.ts` and of the monitor.

/** The tool a session asks its user with where the agent has none of its own (BTN-2138). */
export const ASK_USER_TOOL = 'ask_user'
/** The parameter of the tasks server's address that shows the tool: the launch puts it there (`asksThroughTasks`). */
export const ASK_PARAM = 'ask'

/**
 * Whether the agent's sessions ask through the tasks server's `ask_user` (BTN-2138): Claude Code keeps its own
 * `AskUserQuestion`, and the question tools of the others do not reach the page in the way we run them
 * (`docs/sessions/questions.md`).
 */
export function asksThroughTasks(agent: string): boolean {
  return agent !== CLAUDE
}

export const MAX_QUESTIONS = 4
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 4

const text = { type: 'string' }

export const askUserSpec: ToolSpec = {
  name: ASK_USER_TOOL,
  description:
    'Puts 1-4 questions with ready options to the user on a card. Use it only for a decision that is theirs: one you cannot take from the task, the code or a sensible default. The call does not wait: end your turn right after it, the answer comes as the next message. The card has a field for an own answer, so add no "Other" option. An option you recommend goes first, with "(Recommended)" at the end of its label.',
  inputSchema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_QUESTIONS,
        items: {
          type: 'object',
          properties: {
            question: { ...text, description: 'the whole question, clear without the rest of the chat: what you found and what depends on the answer' },
            header: { ...text, description: 'a tag of the question, up to 12 characters' },
            multiSelect: { type: 'boolean', description: 'true: several options may be chosen together' },
            options: {
              type: 'array',
              minItems: MIN_OPTIONS,
              maxItems: MAX_OPTIONS,
              items: {
                type: 'object',
                properties: {
                  label: { ...text, description: 'the choice in 1-5 words' },
                  description: { ...text, description: 'what it means and what follows from it' },
                  preview: { ...text, description: 'optional: code, a config or a layout to compare, shown in a monospace box' },
                },
                required: ['label', 'description'],
                additionalProperties: false,
              },
            },
          },
          required: ['question', 'header', 'multiSelect', 'options'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  },
}
