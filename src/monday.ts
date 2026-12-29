import type { Board, BoardChoice, Status, Task } from './protocol'
import type { BoardSetup, Label, Shape, WeekStart } from './setup'
import { weekStart } from './tasks'

const URL = 'https://api.monday.com/v2'
// Pinned: monday ships a new version each quarter and retires old ones after about two years.
const VERSION = '2026-10'

/** An error whose message is safe and useful to show. */
export class Notice extends Error {
  signedOut: boolean
  constructor(message: string, signedOut = false) {
    super(message)
    this.signedOut = signedOut
  }
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>

export async function call<T>(
  request: Fetch,
  token: string,
  query: string,
  variables: Record<string, unknown>,
  signal: AbortSignal
): Promise<T> {
  let response: Response
  let body: { data?: T; errors?: { message?: string }[]; error_message?: string } | null
  try {
    response = await request(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: token, 'API-Version': VERSION },
      body: JSON.stringify({ query, variables }),
      // A redirect would carry the token to another address.
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    })
    body = (await response.json().catch(() => null)) as typeof body
  } catch {
    throw new Notice('Cannot reach monday. Check your connection and refresh.')
  }
  if (response.status === 401) throw new Notice('monday refused this token. Connect again.', true)
  if (response.status === 429) throw new Notice('monday is limiting requests. Try again in a minute.')
  const problem = body?.errors?.[0]?.message ?? body?.error_message
  if (problem) throw new Notice(`monday said: ${problem.slice(0, 200)}`)
  if (!response.ok || !body?.data) throw new Notice(`monday answered with an error (${response.status}).`)
  return body.data
}

type RawLabel = { id: number; label: string; index: number; is_done?: boolean; is_deactivated: boolean; hex: string }
type RawColumn = { id: string; title: string; type: string; settings: { labels?: RawLabel[] } | null }

/** In the order monday shows them. A status value stores the label's `id`; `index` is only its place. */
function labels(column: Pick<RawColumn, 'settings'> | undefined): Label[] {
  return (column?.settings?.labels ?? [])
    .filter((each) => each.label && !each.is_deactivated)
    .sort((a, b) => a.index - b.index)
    .map((each) => ({ id: each.id, label: each.label, color: each.hex, done: Boolean(each.is_done) }))
}

export const ME = '{ me { id name teams { id } } }'
export type RawMe = { me: { id: string; name: string; teams: { id: string }[] | null } }

const CHOICE = 'id name type workspace { name }'
export const BOARDS = `query ($page: Int!, $limit: Int!) {
  boards(limit: $limit, page: $page, order_by: used_at) { ${CHOICE} }
}`
export const FIND = `query ($boards: [ID!]) { boards(ids: $boards) { ${CHOICE} } }`
export type RawChoice = { id: string; name: string; type: string; workspace: { name: string } | null }

/** Leaves out docs, subitem boards and apps, which monday lists as boards too. */
export function choices(raw: (RawChoice | null)[]): BoardChoice[] {
  return raw.flatMap((each) =>
    each?.type === 'board' ? [{ id: each.id, name: each.name, workspace: each.workspace?.name ?? 'Main workspace' }] : []
  )
}

export const INSPECT = `query ($boards: [ID!]) {
  boards(ids: $boards, limit: 25) {
    id name groups { id title }
    columns(types: [status, date, timeline, people]) { id title type settings }
  }
}`
export type RawShape = { id: string; name: string; groups: { id: string; title: string }[]; columns: RawColumn[] }
export function shape(raw: RawShape): Shape {
  const columns = raw.columns.map((each) => ({ id: each.id, title: each.title, type: each.type, labels: labels(each) }))
  return { id: raw.id, name: raw.name, groups: raw.groups, columns }
}

const ITEMS = `cursor items { id name url group { id } column_values(ids: $columns) {
  id text
  ... on StatusValue { index label }
  ... on DateValue { date }
  ... on TimelineValue { to }
  ... on PeopleValue { persons_and_teams { id kind } }
} }`
export const LOAD = `query ($board: [ID!], $columns: [String!], $status: [String!], $limit: Int!) {
  boards(ids: $board) {
    name groups { id title } columns(ids: $status) { settings }
    items_page(limit: $limit) { ${ITEMS} }
  }
}`
export const MORE = `query ($cursor: String!, $columns: [String!], $limit: Int!) {
  next_items_page(cursor: $cursor, limit: $limit) { ${ITEMS} }
}`
export type RawItem = {
  id: string
  name: string
  url: string
  group: { id: string } | null
  column_values: {
    id: string
    text?: string | null
    index?: number | null
    label?: string | null
    date?: string | null
    to?: string | null
    persons_and_teams?: { id: string; kind: string }[] | null
  }[]
}
export type RawPage = { cursor: string | null; items: RawItem[] }
export type RawBoard = {
  name: string
  groups: { id: string; title: string }[]
  columns: Pick<RawColumn, 'settings'>[]
  items_page: RawPage
}

export function columnsOf(board: BoardSetup): string[] {
  return [board.status, board.due?.id, board.week, board.priority, board.owner].filter((id) => id != null)
}

export function boardView(setup: BoardSetup, raw: RawBoard): Board {
  const statuses: Status[] = labels(raw.columns[0]).map(({ id, label, color }) => ({ id, label, color }))
  const { id, done, hold, doneGroups } = setup
  return {
    id, name: raw.name, groups: raw.groups, statuses, done, hold, doneGroups,
    hasOwner: setup.owner !== null, hasDue: setup.due !== null
  }
}

export function task(setup: BoardSetup, raw: RawItem, me: RawMe['me']): Task {
  const column = (id: string | null | undefined) => raw.column_values.find((each) => each.id === id)
  const status = column(setup.status)
  const due = column(setup.due?.id)
  const owner = column(setup.owner)
  const teams = new Set(me.teams?.map((each) => String(each.id)))
  const isMe = (each: { id: string; kind: string }) =>
    each.kind === 'team' ? teams.has(String(each.id)) : String(each.id) === String(me.id)
  return {
    id: raw.id,
    board: setup.id,
    name: raw.name,
    url: raw.url,
    group: raw.group?.id ?? '',
    status: status?.label ? (status.index ?? null) : null,
    statusLabel: status?.label ?? '',
    priority: column(setup.priority)?.label || null,
    due: (due?.date || due?.to || '').slice(0, 10) || null,
    week: column(setup.week)?.date || null,
    owners: owner?.text ?? '',
    mine: setup.owner === null || Boolean(owner?.persons_and_teams?.some(isMe))
  }
}

export const SET_STATUS = `mutation ($board: ID!, $item: ID!, $values: JSON!) {
  change_multiple_column_values(board_id: $board, item_id: $item, column_values: $values) { id }
}`
export const ADD = `mutation ($board: ID!, $group: String, $name: String!, $values: JSON!) {
  create_item(board_id: $board, group_id: $group, item_name: $name, column_values: $values) { id }
}`

export function newItemValues(board: BoardSetup, due: string | null, userId: string, first: WeekStart): string {
  const values: Record<string, unknown> = {}
  if (board.start !== null) values[board.status] = { index: board.start }
  if (board.owner) values[board.owner] = { personsAndTeams: [{ id: Number(userId), kind: 'person' }] }
  if (due && board.due) values[board.due.id] = board.due.type === 'date' ? { date: due } : { from: due, to: due }
  if (due && board.week) values[board.week] = { date: weekStart(due, first) }
  return JSON.stringify(values)
}
