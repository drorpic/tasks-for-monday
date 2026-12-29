// Made-up boards in the shape monday returns. Label ids and places differ on purpose, as in monday.
import type { RawBoard, RawItem, RawShape } from './monday'

const label = (id: number, name: string, index: number, more = {}) => ({
  id, label: name, index, is_done: false, is_deactivated: false, hex: '#757575', ...more
})
export const STATUS = {
  labels: [
    label(0, 'In Progress', 1),
    label(1, 'Shipped', 2, { is_done: true, hex: '#00c875' }),
    label(3, 'On Hold', 6),
    label(9, 'Old', 7, { is_deactivated: true }),
    label(17, 'Not Started', 0)
  ]
}
const column = (id: string, title: string, type: string, settings: RawShape['columns'][0]['settings'] = null) => ({ id, title, type, settings })

export const TEAM: RawShape = {
  id: '200',
  name: 'Team plan',
  groups: [
    { id: 'g1', title: 'Email' },
    { id: 'g2', title: 'Paid Ads' }
  ],
  columns: [
    column('prio', 'Priority', 'status', { labels: [label(2, 'High', 0)] }),
    column('state', 'Status', 'status', STATUS),
    column('week', 'Week Due', 'date'),
    column('due', 'Due Date', 'date'),
    column('who', 'Owner', 'people')
  ]
}
export const HOME: RawShape = {
  id: '100',
  name: 'Home',
  groups: [
    { id: 'topics', title: 'Group Title' },
    { id: 'gd', title: 'Done' }
  ],
  columns: [column('s', 'Progress', 'status', STATUS), column('t', 'When', 'timeline')]
}
export const NOTES: RawShape = { id: '300', name: 'Notes', groups: [], columns: [column('d', 'Date', 'date')] }

export const item = (id: string, group: string, values: Record<string, Omit<RawItem['column_values'][0], 'id'>>): RawItem => ({
  id,
  name: `Item ${id}`,
  url: `https://example.monday.com/boards/1/pulses/${id}`,
  group: { id: group },
  column_values: Object.entries(values).map(([key, value]) => ({ id: key, ...value }))
})

export const board = (shape: RawShape, status: string, items: RawItem[], cursor: string | null = null): RawBoard => ({
  name: shape.name,
  groups: shape.groups,
  columns: shape.columns.filter((each) => each.id === status),
  items_page: { cursor, items }
})
