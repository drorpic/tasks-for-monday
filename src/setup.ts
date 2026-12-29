// Which boards the person picked, and what their columns mean. No board is built in.
export type WeekStart = 0 | 1
export type BoardSetup = {
  id: string
  name: string
  status: string
  /** Status label ids that mean done. The first is what the circle sets. */
  done: number[]
  hold: number[]
  /** The status a new task starts with. */
  start: number | null
  due: { id: string; type: 'date' | 'timeline' } | null
  owner: string | null
  priority: string | null
  /** A date column naming the week a task is planned for, not a day it is due. */
  week: string | null
  /** Groups whose items count as done whatever their status. */
  doneGroups: string[]
}
export type Setup = { boards: BoardSetup[]; weekStart: WeekStart }

export type Label = { id: number; label: string; color: string; done: boolean }
export type Column = { id: string; title: string; type: string; labels: Label[] }
export type Shape = { id: string; name: string; columns: Column[]; groups: { id: string; title: string }[] }

export const MAX_BOARDS = 8

const DONE = /^(done|completed?|closed|finished|archived?)$/i

export function guessLabels(column: Column | undefined): Pick<BoardSetup, 'done' | 'hold' | 'start'> {
  const labels = column?.labels ?? []
  const flagged = labels.filter((each) => each.done)
  const done = flagged.length ? flagged : labels.filter((each) => DONE.test(each.label.trim()))
  return {
    done: done.map((each) => each.id),
    hold: labels.filter((each) => /\bhold\b|paused/i.test(each.label)).map((each) => each.id),
    start: labels.find((each) => /^(not started|to.?do|backlog|new)$/i.test(each.label.trim()))?.id ?? null
  }
}

/** A first guess from titles and types; null when the board has no status column. */
export function guess(shape: Shape): BoardSetup | null {
  const pick = (type: string, title: RegExp, not?: RegExp) => {
    const all = shape.columns.filter((each) => each.type === type && !not?.test(each.title))
    return all.find((each) => title.test(each.title)) ?? null
  }
  const priority = pick('status', /priority|urgency/i)
  const states = shape.columns.filter((each) => each.type === 'status' && each !== priority)
  const status = pick('status', /status|state|stage/i) ?? states[0]
  if (!status) return null
  const week = pick('date', /week/i)
  const due =
    pick('date', /due|deadline|\bend\b/i, /week/i) ??
    shape.columns.find((each) => each.type === 'date' && each !== week && !/creat|start/i.test(each.title)) ??
    shape.columns.find((each) => each.type === 'timeline')
  const owner = pick('people', /owner|assign|responsible|person/i) ?? pick('people', /./)
  return {
    id: shape.id,
    name: shape.name,
    status: status.id,
    ...guessLabels(status),
    due: due ? { id: due.id, type: due.type as 'date' | 'timeline' } : null,
    owner: owner?.id ?? null,
    priority: priority?.id ?? null,
    week: week?.id ?? null,
    doneGroups: shape.groups.filter((each) => DONE.test(each.title.trim())).map((each) => each.id)
  }
}

/** Keeps earlier choices that still exist on the board, and guesses again when its status is gone. */
export function refit(shape: Shape, old: BoardSetup | undefined): BoardSetup | null {
  const status = shape.columns.find((each) => each.id === old?.status && each.type === 'status')
  if (!old || !status) return guess(shape)
  const has = (id: string | null, type: string) =>
    shape.columns.some((each) => each.id === id && each.type === type) ? id : null
  const label = (id: number) => status.labels.some((each) => each.id === id)
  return {
    ...old,
    name: shape.name,
    done: old.done.filter(label),
    hold: old.hold.filter(label),
    start: old.start !== null && label(old.start) ? old.start : null,
    due: old.due && has(old.due.id, old.due.type) ? old.due : null,
    owner: has(old.owner, 'people'),
    priority: has(old.priority, 'status'),
    week: has(old.week, 'date'),
    doneGroups: old.doneGroups.filter((id) => shape.groups.some((each) => each.id === id))
  }
}

const isBoard = (value: unknown): value is string => typeof value === 'string' && /^\d{1,20}$/.test(value)
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,120}$/.test(value)
const maybeId = (value: unknown): value is string | null => value === null || isId(value)
const isLabel = (value: unknown): value is number => Number.isInteger(value)
const every = <T>(value: unknown, test: (each: unknown) => each is T): value is T[] =>
  Array.isArray(value) && value.length <= 200 && value.every(test)

/** The setup rebuilt from known fields only, or null when any part is not what it should be. */
export function readSetup(value: unknown): Setup | null {
  const { boards, weekStart } = (value ?? {}) as Partial<Setup>
  if (!Array.isArray(boards) || boards.length === 0 || boards.length > MAX_BOARDS) return null
  if (weekStart !== 0 && weekStart !== 1) return null
  const clean: BoardSetup[] = []
  for (const each of boards) {
    const { id, name, status, done, hold, start, due, owner, priority, week, doneGroups } = each ?? {}
    if (!isBoard(id) || typeof name !== 'string' || !isId(status)) return null
    if (!every(done, isLabel) || done.length === 0 || !every(hold, isLabel)) return null
    if (start !== null && !isLabel(start)) return null
    if (due !== null && !(isId(due?.id) && (due.type === 'date' || due.type === 'timeline'))) return null
    if (!maybeId(owner) || !maybeId(priority) || !maybeId(week) || !every(doneGroups, isId)) return null
    if (clean.some((other) => other.id === id)) return null
    clean.push({
      id, name: name.slice(0, 300), status, done, hold, start,
      due: due && { id: due.id, type: due.type },
      owner, priority, week, doneGroups
    })
  }
  return { boards: clean, weekStart }
}
