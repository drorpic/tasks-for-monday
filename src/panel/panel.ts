import { PROMPT_LIMIT, promptFor } from '../prompt'
import { AGENTS } from '../protocol'
import type { Agent, Answer, Board, Snapshot, Task } from '../protocol'
import type { Setup } from '../setup'
import { addDays, dayLabel, dayName, isDone, level, localDay, monthGrid, monthName, monthStart, sectionOf, SECTIONS, sortTasks, weekStart } from '../tasks'
import type { Section } from '../tasks'
import { el, icon, select } from './dom'
import { drawSetup } from './setup'

const REFRESH_EVERY = 5 * 60_000
const COLORS = ['#4180ff', '#c77100', '#4fa52e', '#ca3fee', '#148fad', '#e05095', '#b29104', '#8a63d2']

type Saved = {
  scope: 'mine' | 'all'
  /** A board id, or 'all'. */
  board: string
  view: 'date' | 'group' | 'calendar'
  closed: Section[]
  closedGroups: string[]
  newBoard: string
  newGroup: string
  agent: Agent
  surface: 'chat' | 'terminal'
}
const saved: Saved = {
  scope: 'mine',
  board: 'all',
  view: 'date',
  closed: ['Later', 'No date', 'On hold'],
  closedGroups: [],
  newBoard: '',
  newGroup: '',
  agent: 'claude',
  surface: 'chat',
  ...(JSON.parse(localStorage.getItem('view') ?? '{}') as Partial<Saved>)
}
function save(change: Partial<Saved>): void {
  Object.assign(saved, change)
  localStorage.setItem('view', JSON.stringify(saved))
}

const app = document.getElementById('app')!
const toast = document.getElementById('toast')!
const pending = new Set<string>()
let data: Snapshot | null = null
let setup: Setup | null = null
let connected = false
let loading = false
let problem = ''
let search = ''
let edits = 0
/** The one open card, by task id. */
let opened = ''
/** The calendar's chosen day; null follows today, past midnight too. */
let chosenDay: string | null = null
/** The first day of the month on show; null follows the chosen day. */
let shownMonth: string | null = null
/** Whether the chosen day has the screen to itself, in place of the calendar. */
let dayOpen = false
/** Set for the one draw that switches screens, so a refresh never replays the slide. */
let slide = ''
let toastTimer = 0

function failed(message: string): void {
  problem = message
  draw()
}

/** The value, or undefined after showing what went wrong. */
async function ask<T>(request: Promise<Answer<T>>): Promise<T | undefined> {
  try {
    const answer = await request
    if (answer.ok) return answer.value
    if (answer.signedOut && connected) {
      connected = false
      drawConnect()
    }
    failed(answer.message)
  } catch {
    failed('The plugin did not answer. Refresh, or restart it in Settings → Plugins.')
  }
  return undefined
}

async function refresh(): Promise<void> {
  if (loading || !connected || !setup) return
  loading = true
  draw()
  const before = edits
  const asked = setup
  const next = await ask(orca.plugin.request('load', undefined, { timeoutMs: 90_000 }))
  loading = false
  // The boards were changed meanwhile, so this answer is about the old ones.
  if (asked !== setup) return refresh()
  if (next) {
    // An edit made while this was loading is newer than what it read.
    if (before === edits && pending.size === 0) data = next
    problem = ''
  }
  draw()
}

/** Puts a task back too, when a refresh dropped it after it was marked Done. */
function put(task: Task): void {
  if (!data) return
  const others = data.tasks.filter((each) => each.id !== task.id)
  data = { ...data, tasks: [...others, task] }
}

function say(text: string, action?: () => void): void {
  clearTimeout(toastTimer)
  toast.replaceChildren(
    el('span', {}, text),
    ...(action ? [el('button', { onclick: action }, 'Undo')] : [])
  )
  toast.hidden = false
  toastTimer = window.setTimeout(() => (toast.hidden = true), 8000)
}

async function changeStatus(task: Task, status: number | null, canUndo = true): Promise<void> {
  if (status === task.status || pending.has(task.id)) return
  pending.add(task.id)
  edits++
  problem = ''
  toast.hidden = true
  const board = boardOf(task)
  const statusLabel = board.statuses.find((each) => each.id === status)?.label ?? ''
  const changed = { ...task, status, statusLabel }
  if (isDone(changed, board) && !isDone(task, board)) {
    const row = document.querySelector(`[data-task="${CSS.escape(task.id)}"]`)
    row?.classList.add('completing')
    await new Promise((resolve) => setTimeout(resolve, 260))
  }
  put(changed)
  draw()
  const input = { board: task.board, id: task.id, status }
  const done = await ask(orca.plugin.request('setStatus', input))
  pending.delete(task.id)
  edits++
  if (done === undefined) put(task)
  else if (canUndo) {
    say(`${statusLabel || 'No status'}: ${task.name}`, () => void changeStatus(changed, task.status, false))
  }
  draw()
}

function button(name: Parameters<typeof icon>[0], label: string, onclick: () => void, extra = {}) {
  return el('button', { class: 'icon', 'aria-label': label, title: label, onclick, ...extra }, icon(name, 20))
}

function boardOf(task: Task): Board {
  return data!.boards.find((each) => each.id === task.board)!
}

type Group = { key: string; title: string; color: string }

/** Every heading of the group view, in monday's order. A board with one real group is one heading. */
function groups(): Group[] {
  const found: { key: string; title: string; board: string }[] = []
  for (const board of data?.boards ?? []) {
    const open = board.groups.filter((each) => !board.doneGroups.includes(each.id))
    if (open.length < 2) found.push({ key: board.id, title: board.name, board: board.name })
    else for (const each of board.groups) found.push({ key: `${board.id}/${each.id}`, title: each.title, board: board.name })
  }
  return found.map(({ key, title, board }, place) => {
    const twice = found.some((other) => other.key !== key && other.title === title)
    return { key, title: twice ? `${title} · ${board}` : title, color: COLORS[place % COLORS.length]! }
  })
}

function groupOf(task: Task, all: Group[]): Group {
  const found = all.find((each) => each.key === task.board || each.key === `${task.board}/${task.group}`)
  return found ?? { key: `${task.board}/`, title: boardOf(task).name, color: '#999999' }
}

/** The task's own group title, when its board has more than one. */
function groupTitle(task: Task): string | null {
  const { groups: all } = boardOf(task)
  return all.length > 1 ? (all.find((each) => each.id === task.group)?.title ?? null) : null
}

function place(task: Task, today: string): Section {
  const held = task.status !== null && boardOf(task).hold.includes(task.status)
  return sectionOf(task, held, today, data!.weekStart)
}

function dateTag(task: Task, section: Section, today: string): HTMLElement | null {
  const label = dayLabel(task)
  if (!label) return null
  const near: Record<string, string> = { [today]: 'Today', [addDays(today, 1)]: 'Tomorrow' }
  const text = (task.due && near[task.due]) || label
  const tone = section === 'Overdue' ? 'late' : section === 'Today' ? 'now' : ''
  return el('span', { class: `date ${tone}` }, icon('calendar', 14), text)
}

function hash(group: Group): HTMLElement {
  return el('i', { class: 'hash', color: group.color }, icon('hash', 14))
}

/** Fills as tasks get done. The heading says the same in words. */
function bar(left: number, total: number): HTMLElement {
  const fill = el('i')
  fill.style.width = `${((total - left) / total) * 100}%`
  return el('span', { class: 'bar', 'aria-hidden': 'true' }, fill)
}

/** What an open card adds. Empty fields are left out. */
function details(task: Task): HTMLElement {
  const facts: [string, string | null][] = [
    ['Board', data!.boards.length > 1 ? boardOf(task).name : null],
    ['Group', groupTitle(task)],
    ['Status', task.statusLabel || 'No status'],
    ['Priority', task.priority],
    ['Due', task.due && dayName(task.due)],
    ['Week of', task.week && dayName(task.week)],
    ['Owner', task.owners || (boardOf(task).hasOwner ? 'No owner' : null)]
  ]
  return el(
    'div',
    { class: 'details', id: `details-${task.id}` },
    el('dl', {}, ...facts.flatMap(([name, value]) => (value ? [el('dt', {}, name), el('dd', {}, value)] : []))),
    el(
      'div',
      { class: 'choices' },
      el(
        'button',
        {
          class: 'primary',
          'data-key': `monday-${task.id}`,
          onclick: () => void orca.shell?.openExternal(task.url).catch(() => failed('Could not open monday.'))
        },
        'Open in monday ↗'
      ),
      el(
        'button',
        { class: 'outline', 'data-key': `send-${task.id}`, onclick: () => void openSend(task) },
        'Send to agent'
      )
    )
  )
}

function row(task: Task, section: Section, today: string, all: Group[]): HTMLElement {
  const { statuses, done, hasOwner } = boardOf(task)
  const now = statuses.find((each) => each.id === task.status)
  const options = statuses.map(({ id, label }) => ({ value: String(id), label }))
  // Also a label that was removed from the board but is still on this task.
  if (!now) options.unshift({ value: String(task.status ?? ''), label: task.statusLabel || 'No status' })
  const group = groupOf(task, all)
  const owner = task.owners || (hasOwner ? 'No owner' : '')
  const open = opened === task.id
  // The whole card opens and closes, apart from the controls in it.
  const flip = (event: Event) => {
    if ((event.target as Element).closest('.circle, .status, .details')) return
    opened = open ? '' : task.id
    draw()
  }
  return el(
    'li',
    { class: 'task', 'data-task': task.id, onclick: flip },
    el(
      'button',
      {
        class: `circle ${level(task.priority)}`,
        'aria-label': `Mark done: ${task.name}`,
        title: task.priority ? `Mark done (${task.priority} priority)` : 'Mark done',
        disabled: pending.has(task.id),
        'data-key': `done-${task.id}`,
        onclick: () => void changeStatus(task, done[0]!)
      },
      icon('check', 14)
    ),
    el(
      'div',
      { class: 'body' },
      el(
        'button',
        {
          class: 'title',
          'aria-expanded': String(open),
          'aria-controls': open ? `details-${task.id}` : null,
          'data-key': `open-${task.id}`
        },
        task.name
      ),
      el(
        'div',
        { class: 'meta' },
        dateTag(task, section, today),
        el(
          'span',
          { class: 'status', color: now?.color },
          select(
            {
              'aria-label': `Status of ${task.name}`,
              'data-key': `status-${task.id}`,
              disabled: pending.has(task.id),
              onchange: (event: Event) => {
                const { value } = event.target as HTMLSelectElement
                void changeStatus(task, value === '' ? null : Number(value))
              }
            },
            options,
            String(task.status ?? '')
          )
        ),
        // By group, the heading above already says it.
        saved.view !== 'group'
          ? el('span', { class: 'tag', title: group.title }, el('span', {}, group.title), hash(group))
          : null
      ),
      saved.scope === 'all' && owner ? el('div', { class: 'owner' }, owner) : null,
      open ? details(task) : null
    )
  )
}

/** Whether the scope and board choices include a task. Search and Done are separate. */
function chosen(task: Task): boolean {
  return (saved.scope === 'all' || task.mine) && (saved.board === 'all' || task.board === saved.board)
}

function visible(): Task[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return (data?.tasks ?? []).filter((task) => {
    const text = `${task.name} ${groupTitle(task) ?? ''} ${boardOf(task).name} ${task.owners}`.toLowerCase()
    return (
      !isDone(task, boardOf(task)) &&
      chosen(task) &&
      words.every((word) => text.includes(word))
    )
  })
}

type Part = {
  key: string
  heading: string
  tasks: Task[]
  mark: HTMLElement | null
  /** Every task in the group, a search aside. */
  progress: { left: number; total: number } | null
  closed: boolean
  close: (shut: boolean) => void
}

const without = <T,>(list: T[], item: T) => list.filter((each) => each !== item)

/** What the chosen day holds: tasks due then, late ones when it is today, and that week's plan. */
function agenda(tasks: Task[], today: string): Part[] {
  const day = chosenDay ?? today
  const week = weekStart(day, data!.weekStart)
  const part = (key: string, heading: string, inside: Task[]): Part => ({
    key,
    heading,
    tasks: sortTasks(inside),
    mark: null,
    progress: null,
    closed: saved.closedGroups.includes(key),
    close: (shut: boolean) =>
      save({ closedGroups: shut ? [...saved.closedGroups, key] : without(saved.closedGroups, key) })
  })
  const late = day === today ? tasks.filter((task) => place(task, today) === 'Overdue') : []
  const planned = tasks.filter(
    (task) => !task.due && task.week && weekStart(task.week, data!.weekStart) === week && !late.includes(task)
  )
  return [
    part('calendar/day', `${day === today ? 'Today · ' : ''}${dayName(day)}`, tasks.filter((task) => task.due === day)),
    part('calendar/late', 'Overdue', late),
    part('calendar/week', 'Planned for this week', planned)
  ].filter((each) => each.key === 'calendar/day' || each.tasks.length > 0)
}

function calendar(tasks: Task[], today: string): HTMLElement {
  const day = chosenDay ?? today
  const month = shownMonth ?? monthStart(day)
  const days = monthGrid(month, data!.weekStart)
  const due = new Map<string, number>()
  for (const task of tasks) if (task.due) due.set(task.due, (due.get(task.due) ?? 0) + 1)
  // One day is in the Tab order; the arrow keys move from it.
  const entry = days.includes(day) ? day : month
  const pick = (next: string, focus = false) => {
    chosenDay = next === today ? null : next
    shownMonth = null
    draw()
    if (focus) document.querySelector<HTMLElement>(`[data-key="day-${next}"]`)?.focus()
  }
  const show = (next: string) => {
    dayOpen = true
    slide = 'rise'
    pick(next)
    scrollTo(0, 0)
    document.querySelector<HTMLElement>('[data-key="calendar-back"]')?.focus()
  }
  const turn = (months: number) => {
    shownMonth = monthStart(month, months)
    draw()
  }
  const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
  return el(
    'div',
    { class: `calendar ${slide}`, role: 'group', 'aria-label': 'Calendar' },
    el(
      'div',
      { class: 'month' },
      el('strong', { 'aria-live': 'polite' }, monthName(month)),
      el(
        'button',
        { class: 'outline', 'data-key': 'calendar-today', 'aria-label': 'Go to today', onclick: () => pick(today) },
        'Today'
      ),
      button('left', 'Previous month', () => turn(-1), { 'data-key': 'calendar-previous' }),
      button('right', 'Next month', () => turn(1), { 'data-key': 'calendar-next' })
    ),
    el(
      'div',
      { class: 'days' },
      ...days.slice(0, 7).map((each) => el('small', { 'aria-hidden': 'true' }, dayName(each).slice(0, 2))),
      ...days.map((each) => {
        const count = due.get(each) ?? 0
        const kind = [
          each === today ? 'today' : '',
          each.slice(0, 7) === month.slice(0, 7) ? '' : 'outside',
          count && each < today ? 'late-day' : ''
        ]
        return el(
          'button',
          {
            class: `day ${kind.filter(Boolean).join(' ')}`,
            'data-key': `day-${each}`,
            'aria-label': `${dayName(each)}${each === today ? ', today' : ''}, ${count || 'no'} ${count === 1 ? 'task' : 'tasks'}`,
            'aria-pressed': String(each === day),
            tabindex: each === entry ? '0' : '-1',
            onclick: () => show(each),
            onkeydown: (event: KeyboardEvent) => {
              const step = STEPS[event.key]
              if (!step) return
              event.preventDefault()
              pick(addDays(each, step), true)
            }
          },
          String(Number(each.slice(8))),
          el('span', { class: 'dots' }, ...Array.from({ length: Math.min(count, 3) }, () => el('i')))
        )
      })
    )
  )
}

/** The chosen day on its own: only what is due then, and the way back. */
function dayScreen(tasks: Task[], today: string, all: Group[]): HTMLElement {
  const { heading, tasks: inside } = agenda(tasks, today)[0]!
  const back = () => {
    dayOpen = false
    slide = 'fall'
    draw()
    document.querySelector<HTMLElement>(`[data-key="day-${chosenDay ?? today}"]`)?.focus()
  }
  return el(
    'section',
    { class: `day-screen ${slide}`, 'aria-label': heading },
    el('button', { class: 'outline back', 'data-key': 'calendar-back', 'aria-label': 'Back to calendar', onclick: back }, icon('left', 16), 'Calendar'),
    el('div', { class: 'heading' }, el('strong', {}, heading), el('small', {}, String(inside.length))),
    inside.length === 0 ? el('p', { class: 'empty' }, search ? 'No matching tasks.' : 'Nothing due this day.') : null,
    el('ul', {}, ...inside.map((task) => row(task, place(task, today), today, all)))
  )
}

function sections(tasks: Task[], today: string, all: Group[]): Part[] {
  if (saved.view === 'calendar') return agenda(tasks, today)
  if (saved.view === 'date') {
    return SECTIONS.map((name) => ({
      key: name,
      heading: name === 'Today' ? `Today · ${dayName(today)}` : name,
      tasks: sortTasks(tasks.filter((task) => place(task, today) === name)),
      mark: null,
      progress: null,
      closed: saved.closed.includes(name),
      close: (shut: boolean) =>
        save({ closed: shut ? [...saved.closed, name] : without(saved.closed, name) })
    })).filter((part) => part.tasks.length > 0)
  }
  return all.flatMap((group) => {
    const inside = sortTasks(tasks.filter((task) => groupOf(task, all).key === group.key))
    if (inside.length === 0) return []
    const whole = data!.tasks.filter((task) => chosen(task) && groupOf(task, all).key === group.key)
    const held = (task: Task) => place(task, today) === 'On hold'
    return {
      key: `group-${group.key}`,
      heading: group.title,
      tasks: [...inside.filter((task) => !held(task)), ...inside.filter(held)],
      mark: hash(group),
      progress: { left: whole.filter((task) => !isDone(task, boardOf(task))).length, total: whole.length },
      closed: saved.closedGroups.includes(group.key),
      close: (shut: boolean) =>
        save({ closedGroups: shut ? [...saved.closedGroups, group.key] : without(saved.closedGroups, group.key) })
    }
  })
}

function drawList(list: HTMLElement): void {
  const today = localDay(new Date())
  const tasks = visible()
  const parts: Node[] = []
  if (problem) parts.push(el('p', { class: 'problem', role: 'alert' }, problem))
  for (const each of data?.problems ?? []) parts.push(el('p', { class: 'problem' }, each))
  const all = groups()
  const alone = saved.view === 'calendar' && dayOpen
  if (data && saved.view === 'calendar') parts.push(alone ? dayScreen(tasks, today, all) : calendar(tasks, today))
  slide = ''
  for (const { key, heading, tasks: inside, mark, progress, closed, close } of data && !alone ? sections(tasks, today, all) : []) {
    // A search opens every section, so a match is never hidden.
    const open = search !== '' || !closed
    const toggle = () => {
      close(open)
      draw()
    }
    parts.push(
      el(
        'section',
        {},
        el(
          'button',
          { class: 'heading', 'aria-expanded': String(open), 'data-key': `section-${key}`, onclick: toggle },
          icon('chevron', 16),
          mark,
          el('strong', {}, heading),
          progress
            ? el('small', { class: 'left' }, `${progress.left} of ${progress.total} left`)
            : el('small', {}, String(inside.length)),
          progress ? bar(progress.left, progress.total) : null
        ),
        open && inside.length === 0 ? el('p', { class: 'empty' }, search ? 'No matching tasks.' : 'Nothing due this day.') : null,
        open ? el('ul', {}, ...inside.map((task) => row(task, place(task, today), today, all))) : null
      )
    )
  }
  if (data && tasks.length === 0 && saved.view !== 'calendar') {
    parts.push(el('p', { class: 'empty' }, search ? 'No matching tasks.' : 'Nothing open. Enjoy it.'))
  }
  if (!data && loading) parts.push(el('p', { class: 'muted' }, 'Loading your tasks…'))
  // Redrawing replaces the buttons, so keyboard focus is put back on the same one.
  const key = (document.activeElement as HTMLElement | null)?.dataset.key
  list.replaceChildren(...parts)
  if (key) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
}

/** Refreshes what changes; the header and forms stay in place so typing is never interrupted. */
function draw(): void {
  const list = document.getElementById('list')
  if (!list) {
    const slot = document.getElementById('problem')
    if (slot) slot.textContent = problem
    return
  }
  const count = visible().length
  // Mine and all are the same thing when no board has an owner column.
  const owned = !setup || setup.boards.some((each) => each.owner !== null)
  document.getElementById('scope')!.hidden = !owned
  document.getElementById('name')!.textContent = saved.scope === 'mine' && owned ? 'My tasks' : 'All tasks'
  document.getElementById('count')!.textContent = data ? `${count} open ${count === 1 ? 'task' : 'tasks'}` : ''
  document.getElementById('refresh')!.classList.toggle('spin', loading)
  document.getElementById('filter')!.classList.toggle('on', saved.board !== 'all')
  for (const each of Array.from(document.querySelectorAll<HTMLElement>('[data-scope]'))) {
    each.setAttribute('aria-pressed', String(each.dataset.scope === saved.scope))
  }
  drawList(list)
}

function toggle(id: string, field: string): void {
  const node = document.getElementById(id)!
  node.hidden = !node.hidden
  if (!node.hidden) node.querySelector<HTMLElement>(field)?.focus()
}

function addForm(): HTMLElement {
  const name = el('input', { name: 'name', placeholder: 'Task name', 'aria-label': 'Task name', maxlength: 255, autocomplete: 'off' })
  const group = el('select', { 'aria-label': 'Group' })
  const first = setup?.weekStart ?? 0
  const due = select(
    { 'aria-label': 'Due' },
    [
      { value: 'none', label: 'No date' },
      { value: 'today', label: 'Today' },
      { value: 'tomorrow', label: 'Tomorrow' },
      { value: 'next-week', label: first === 0 ? 'Next Sunday' : 'Next Monday' }
    ],
    'none'
  )
  const board = select(
    { 'aria-label': 'Board', onchange: () => showBoard() },
    (setup?.boards ?? []).map((each) => ({ value: each.id, label: each.name })),
    saved.newBoard
  )
  if (board.selectedIndex < 0) board.selectedIndex = 0
  const showBoard = () => {
    const now = data?.boards.find((each) => each.id === board.value)
    const open = (now?.groups ?? []).filter((each) => !now!.doneGroups.includes(each.id))
    group.hidden = open.length < 2
    group.replaceChildren(...open.map((each) => el('option', { value: each.id }, each.title)))
    group.value = saved.newGroup
    if (group.selectedIndex < 0) group.selectedIndex = 0
    due.hidden = !now?.hasDue
  }
  const submit = el('button', { class: 'primary', type: 'submit' }, 'Add task')
  const form = el(
    'form',
    {
      id: 'add',
      class: 'box',
      hidden: true,
      onsubmit: async (event: Event) => {
        event.preventDefault()
        if (!name.value.trim() || submit.disabled) return
        submit.disabled = true
        const input = {
          board: board.value,
          name: name.value.trim(),
          due: due.hidden ? null : dueDay(due.value),
          group: group.value || null
        }
        save({ newBoard: input.board, newGroup: group.value })
        const done = await ask(orca.plugin.request('add', input))
        submit.disabled = false
        if (!done) {
          // The task may exist even though the answer was lost, so a blind retry could double it.
          failed(`${problem} Check monday before adding it again.`)
          return
        }
        say(`Added: ${input.name}`)
        name.value = ''
        form.hidden = true
        await refresh()
      },
      onkeydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape') form.hidden = true
      }
    },
    name,
    board,
    group,
    due,
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'button', onclick: () => (form.hidden = true) }, 'Cancel'),
      submit
    )
  )
  form.addEventListener('opened', showBoard)
  showBoard()
  return form
}

/** Shows the exact message first. It sits outside the list, so a refresh never interrupts typing. */
async function openSend(task: Task): Promise<void> {
  problem = ''
  const places = await ask(orca.plugin.request('workspaces'))
  if (!places || !connected) return
  draw()
  document.getElementById('send')?.remove()
  toast.hidden = true
  const message = el('textarea', { 'aria-label': 'Message to the agent', rows: 11, maxlength: PROMPT_LIMIT, value: promptFor(task, boardOf(task).name, groupTitle(task)) })
  const agent = select(
    { 'aria-label': 'Agent' },
    Object.entries(AGENTS).map(([value, label]) => ({ value, label })),
    saved.agent
  )
  // Starts on the open one every time, so an old choice never sends a task to the wrong place.
  const target = select(
    { 'aria-label': 'Workspace' },
    places.list.map(({ id, name }) => ({ value: id, label: id === places.open ? `${name} (open now)` : name })),
    places.open ?? places.list[0]!.id
  )
  const surface = select(
    { 'aria-label': 'Open as' },
    [
      { value: 'chat', label: 'In a chat' },
      { value: 'terminal', label: 'In a terminal' }
    ],
    saved.surface
  )
  const wrong = el('p', { class: 'problem', role: 'alert', hidden: true })
  const submit = el('button', { class: 'primary', type: 'submit' }, 'Start agent')
  const close = () => {
    form.remove()
    document.querySelector<HTMLElement>(`[data-key="${CSS.escape(`send-${task.id}`)}"]`)?.focus()
  }
  const send = async (event: Event) => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = true
    wrong.hidden = true
    const place = places.list.find((each) => each.id === target.value)!
    const input = { workspace: place.id, agent: agent.value as Agent, surface: surface.value as Saved['surface'], prompt: message.value }
    save({ agent: input.agent, surface: input.surface })
    const answer = await orca.plugin.request('send', input, { timeoutMs: 60_000 }).catch(() => ({
      ok: false as const,
      message: 'The plugin did not answer. Check your open agents before sending again.'
    }))
    submit.disabled = false
    if (answer.ok) {
      close()
      const instead = answer.value === input.surface ? '' : ', in a terminal'
      say(`${AGENTS[input.agent]} started in ${place.name}${instead}`)
      return
    }
    wrong.textContent = answer.message
    wrong.hidden = false
  }
  const form = el(
    'form',
    {
      id: 'send',
      'aria-label': 'Send to agent',
      onsubmit: send,
      onkeydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !submit.disabled) close()
      }
    },
    el('strong', {}, 'Send to agent'),
    el('p', { class: 'muted' }, 'Starts a new agent in the workspace you pick. Edit the message if you like.'),
    target,
    el('div', { class: 'pair' }, agent, surface),
    message,
    wrong,
    el('div', { class: 'actions' }, el('button', { type: 'button', onclick: close }, 'Cancel'), submit)
  )
  app.append(form)
  message.focus()
}

function dueDay(choice: string): string | null {
  const today = localDay(new Date())
  if (choice === 'today') return today
  if (choice === 'tomorrow') return addDays(today, 1)
  if (choice === 'next-week') return addDays(weekStart(today, setup?.weekStart ?? 0), 7)
  return null
}

function drawTasks(): void {
  // A board that was filtered on may since have been unpicked.
  if (!setup?.boards.some((each) => each.id === saved.board)) save({ board: 'all' })
  const scope = (value: Saved['scope'], label: string) =>
    el('button', { 'data-scope': value, onclick: () => (save({ scope: value }), draw()) }, label)
  const box = el('input', {
    type: 'search',
    placeholder: 'Search name, group or owner',
    'aria-label': 'Search tasks',
    oninput: (event: Event) => {
      search = (event.target as HTMLInputElement).value.trim()
      draw()
    }
  })
  const showSearch = () => {
    toggle('search', 'input')
    box.value = search = ''
    draw()
  }
  const showAdd = () => {
    document.getElementById('add')!.dispatchEvent(new Event('opened'))
    toggle('add', 'input')
  }
  app.replaceChildren(
    el(
      'header',
      {},
      button('search', 'Search', showSearch),
      button('refresh', 'Refresh', () => void refresh(), { id: 'refresh' }),
      button('filter', 'Boards and account', () => toggle('options', 'select'), { id: 'filter' }),
      button('plus', 'Add a task', showAdd, { class: 'icon plus' })
    ),
    el('h1', { id: 'name' }),
    el(
      'div',
      { class: 'summary' },
      icon('done', 16),
      el('span', { id: 'count' }),
      el(
        'label',
        { class: 'view' },
        select(
          {
            'aria-label': 'Arrange tasks',
            onchange: (event: Event) => {
              save({ view: (event.target as HTMLSelectElement).value as Saved['view'] })
              dayOpen = false
              draw()
            }
          },
          [
            { value: 'date', label: 'By date' },
            { value: 'group', label: 'By group' },
            { value: 'calendar', label: 'Calendar' }
          ],
          saved.view
        ),
        icon('chevron', 14)
      )
    ),
    el('div', { id: 'scope', class: 'scope', role: 'group', 'aria-label': 'Whose tasks' }, scope('mine', 'My tasks'), scope('all', 'All tasks')),
    el('div', { id: 'search', hidden: true }, box),
    el(
      'div',
      { id: 'options', class: 'box', hidden: true },
      select(
        {
          'aria-label': 'Board',
          onchange: (event: Event) => {
            save({ board: (event.target as HTMLSelectElement).value as Saved['board'] })
            draw()
          }
        },
        [
          { value: 'all', label: 'All my boards' },
          ...(setup?.boards ?? []).map((each) => ({ value: each.id, label: `Only ${each.name}` }))
        ],
        saved.board
      ),
      el('button', { onclick: () => showSetup() }, 'Boards and columns'),
      el('button', { onclick: () => void disconnect() }, 'Disconnect monday')
    ),
    addForm(),
    el('div', { id: 'list' })
  )
  draw()
}

async function disconnect(): Promise<void> {
  if ((await ask(orca.plugin.request('disconnect'))) === undefined) return
  connected = false
  data = null
  setup = null
  drawConnect()
}

function showSetup(): void {
  problem = ''
  toast.hidden = true
  void drawSetup(
    {
      app,
      boards: (find) => ask(orca.plugin.request('boards', { find }, { timeoutMs: 60_000 })),
      inspect: (boards) => ask(orca.plugin.request('inspect', { boards })),
      save: async (next) => {
        if ((await ask(orca.plugin.request('saveSetup', next))) === undefined) return false
        setup = next
        data = null
        problem = ''
        drawTasks()
        void refresh()
        return true
      },
      cancel: setup ? drawTasks : null,
      disconnect: () => void disconnect()
    },
    setup
  )
}

/** The list, or the board choice when none is saved yet. */
function enter(): void {
  if (!setup) return showSetup()
  drawTasks()
  void refresh()
}

function drawConnect(): void {
  const token = el('input', { type: 'password', 'aria-label': 'monday API token', placeholder: 'monday API token', autocomplete: 'off' })
  const submit = el('button', { class: 'primary', type: 'submit' }, 'Connect')
  const onsubmit = async (event: Event) => {
    event.preventDefault()
    if (!token.value.trim() || submit.disabled) return
    submit.disabled = true
    problem = ''
    draw()
    const done = await ask(orca.plugin.request('connect', { token: token.value }))
    submit.disabled = false
    if (!done) return
    connected = true
    setup = done.setup
    enter()
  }
  toast.hidden = true
  app.replaceChildren(
    el('h1', {}, 'Connect monday'),
    el(
      'p',
      { class: 'muted' },
      'In monday, click your picture, then Developers, then API token. Copy it and paste it here.'
    ),
    el('form', { class: 'box', onsubmit }, token, submit),
    el(
      'p',
      { class: 'muted note' },
      'Orca keeps the token encrypted on this computer, and it is sent only to monday. A token can do everything you can in monday, so do not share it.'
    ),
    el('p', { id: 'problem', class: 'problem', role: 'alert' })
  )
}

async function start(): Promise<void> {
  drawConnect()
  app.hidden = true
  const status = await ask(orca.plugin.request('status'))
  app.hidden = false
  if (!status?.connected) return draw()
  connected = true
  setup = status.setup
  enter()
}

void start()
setInterval(() => void refresh(), REFRESH_EVERY)
