import type { Task } from './protocol'
import { dayLabel } from './tasks'

export const PROMPT_LIMIT = 8000

/** Drops control characters, which a terminal could read as key presses. Tabs and new lines stay. */
export function plain(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

/** Teammates write these fields, so each stays on its own line. */
const line = (text: string) => plain(text).replace(/\s+/g, ' ').trim()

export function promptFor(task: Task, board: string, group: string | null): string {
  const facts: [string, string | null][] = [
    ['Task', task.name],
    ['Board', board],
    ['Group', group],
    ['Status', task.statusLabel],
    ['Priority', task.priority],
    ['Due', task.due ?? dayLabel(task)],
    ['Link', task.url]
  ]
  return [
    'Help me with this monday.com task.',
    '',
    ...facts.flatMap(([name, value]) => (value ? [`${name}: ${line(value)}`] : [])),
    '',
    'Tell me your plan first, and wait for my OK before you change anything.'
  ].join('\n')
}
