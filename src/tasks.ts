// Dates are 'YYYY-MM-DD' strings in this computer's own time zone. They sort and compare as text.
import type { Board, Task } from './protocol'
import type { WeekStart } from './setup'

export const SECTIONS = ['Overdue', 'Today', 'This week', 'Next week', 'Later', 'No date', 'On hold'] as const
export type Section = (typeof SECTIONS)[number]

const noon = (day: string, days = 0) => {
  const [y, m, d] = day.split('-').map(Number)
  // Noon, so a daylight-saving change cannot move it to another day.
  return new Date(y!, m! - 1, d! + days, 12)
}

export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function addDays(day: string, days: number): string {
  return localDay(noon(day, days))
}

/** The first day of the week holding `day`. */
export function weekStart(day: string, first: WeekStart): string {
  return addDays(day, -((noon(day).getDay() - first + 7) % 7))
}

export function isDone(task: Pick<Task, 'status' | 'group'>, board: Pick<Board, 'done' | 'doneGroups'>): boolean {
  return (task.status !== null && board.done.includes(task.status)) || board.doneGroups.includes(task.group)
}

export function sectionOf(task: Pick<Task, 'due' | 'week'>, held: boolean, today: string, first: WeekStart): Section {
  if (held) return 'On hold'
  const thisWeek = weekStart(today, first)
  const nextWeek = addDays(thisWeek, 7)
  if (task.due) {
    if (task.due < today) return 'Overdue'
    if (task.due === today) return 'Today'
  }
  // With only a week, a task is late once that week is over, not the day after it starts.
  const day = task.due ?? task.week
  if (!day) return 'No date'
  if (day < thisWeek) return 'Overdue'
  if (day < nextWeek) return 'This week'
  if (day < addDays(nextWeek, 7)) return 'Next week'
  return 'Later'
}

export type Level = 'high' | 'medium' | 'low' | ''
/** Teams name priorities their own way; an unknown name is treated as no priority. */
export function level(priority: string | null): Level {
  const text = priority ?? ''
  if (/critical|urgent|high|\bp[01]\b/i.test(text)) return 'high'
  if (/medium|normal|\bp2\b/i.test(text)) return 'medium'
  if (/low|minor|\bp[34]\b/i.test(text)) return 'low'
  return ''
}
const RANK: Record<Level, number> = { high: 0, medium: 1, '': 2, low: 3 }

export function sortTasks(tasks: readonly Task[]): Task[] {
  const day = (task: Task) => task.due ?? task.week ?? '9999'
  const rank = (task: Task) => RANK[level(task.priority)]
  return [...tasks].sort(
    (a, b) => day(a).localeCompare(day(b)) || rank(a) - rank(b) || a.name.localeCompare(b.name)
  )
}

export function dayLabel(task: Pick<Task, 'due' | 'week'>): string {
  const day = task.due ?? task.week
  if (!day) return ''
  const text = noon(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return task.due ? text : `Week of ${text}`
}

export function dayName(day: string): string {
  return noon(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** The first day of the month `months` away from the one holding `day`. */
export function monthStart(day: string, months = 0): string {
  const [y, m] = day.split('-').map(Number)
  return localDay(new Date(y!, m! - 1 + months, 1, 12))
}

/** Whole weeks covering the month that starts on `start`. */
export function monthGrid(start: string, first: WeekStart): string[] {
  const end = monthStart(start, 1)
  const days: string[] = []
  for (let day = weekStart(start, first); day < end || days.length % 7 !== 0; day = addDays(day, 1)) days.push(day)
  return days
}

export function monthName(day: string): string {
  return noon(day).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}
