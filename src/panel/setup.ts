import type { BoardChoice } from '../protocol'
import { guessLabels, MAX_BOARDS, refit } from '../setup'
import type { BoardSetup, Column, Setup, Shape, WeekStart } from '../setup'
import { el, select } from './dom'

type Deps = {
  app: HTMLElement
  boards: (find: string | null) => Promise<{ boards: BoardChoice[]; more: boolean } | undefined>
  inspect: (boards: string[]) => Promise<Shape[] | undefined>
  save: (setup: Setup) => Promise<boolean>
  /** Leaves without saving; absent the first time. */
  cancel: (() => void) | null
  disconnect: () => void
}

const localeWeek = (): WeekStart => {
  // weekInfo is missing from TypeScript's own types.
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
    weekInfo?: { firstDay: number }
    getWeekInfo?: () => { firstDay: number }
  }
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay === 7 ? 0 : 1
}

/** Two steps: tick boards, then check what each column means. Nothing is saved before the end. */
export async function drawSetup(deps: Deps, current: Setup | null): Promise<void> {
  const picked = new Map<string, BoardChoice>(
    current?.boards.map(({ id, name }) => [id, { id, name, workspace: '' }])
  )
  let known: BoardChoice[] = []
  let more = false
  let words = ''
  const kept = new Map(current?.boards.map((each) => [each.id, each]))
  let weekStart = current?.weekStart ?? localeWeek()

  const problem = () => el('p', { id: 'problem', class: 'problem', role: 'alert' })

  function chooseBoards(): void {
    const list = el('ul', { class: 'choices-list' })
    const next = el('button', { class: 'primary', onclick: () => void checkColumns(next) })
    const count = () => {
      next.textContent = picked.size ? `Continue with ${picked.size}` : 'Continue'
      next.disabled = picked.size === 0
      for (const box of Array.from(list.querySelectorAll('input'))) {
        box.disabled = !box.checked && picked.size >= MAX_BOARDS
      }
    }
    const draw = () => {
      const all = new Map([...picked, ...known.map((each) => [each.id, each] as const)])
      const terms = words.toLowerCase().split(/\s+/).filter(Boolean)
      const shown = [...all.values()].filter((each) =>
        terms.every((term) => `${each.name} ${each.workspace}`.toLowerCase().includes(term))
      )
      list.replaceChildren(
        ...shown.slice(0, 100).map((each) =>
          el(
            'li',
            {},
            el(
              'label',
              {},
              el('input', {
                type: 'checkbox',
                checked: picked.has(each.id),
                onchange: (event: Event) => {
                  if ((event.target as HTMLInputElement).checked) picked.set(each.id, each)
                  else picked.delete(each.id)
                  count()
                }
              }),
              el('span', {}, each.name, each.workspace ? el('small', {}, each.workspace) : null)
            )
          )
        )
      )
      if (known.length && !shown.length) {
        list.append(el('li', { class: 'muted' }, more ? 'Not in your 500 latest boards. Paste its link above.' : 'No matching boards.'))
      }
      count()
    }
    const search = el('input', {
      type: 'search',
      placeholder: 'Search, or paste a board link',
      'aria-label': 'Search boards or paste a link',
      value: words,
      oninput: async () => {
        const text = search.value.trim()
        const id = /\/boards\/(\d+)/.exec(text)?.[1]
        words = id ? '' : text
        if (id && !known.some((each) => each.id === id)) {
          const found = await deps.boards(id)
          if (search.value.trim() !== text) return
          if (found?.boards.length) known = [...found.boards, ...known]
          else if (found) say('monday cannot find that board, or you do not have access to it.')
        }
        if (id) words = known.find((each) => each.id === id)?.name ?? ''
        draw()
      }
    })
    const wrong = problem()
    const say = (text: string) => (wrong.textContent = text)
    const loading = el('p', { class: 'muted' }, 'Loading your boards…')
    deps.app.replaceChildren(
      el('h1', {}, 'Choose boards'),
      el('p', { class: 'muted' }, `Pick up to ${MAX_BOARDS}. This plugin reads and changes only the boards you pick.`),
      el('div', { class: 'field' }, search),
      wrong,
      list,
      el(
        'div',
        { class: 'footer' },
        deps.cancel
          ? el('button', { onclick: deps.cancel }, 'Cancel')
          : el('button', { onclick: deps.disconnect }, 'Disconnect'),
        next
      )
    )
    draw()
    if (known.length) return
    list.before(loading)
    void deps.boards(null).then((found) => {
      loading.remove()
      if (!found) return
      known = [...known, ...found.boards.filter((each) => !known.some((other) => other.id === each.id))]
      more = found.more
      draw()
    })
  }

  async function checkColumns(next: HTMLButtonElement): Promise<void> {
    next.disabled = true
    const shapes = await deps.inspect([...picked.keys()])
    next.disabled = false
    if (!shapes) return
    const drafts = shapes.map((shape) => ({ shape, board: refit(shape, kept.get(shape.id)) }))
    const usable = drafts.flatMap(({ board }) => (board ? [board] : []))
    const wrong = problem()
    const submit = el('button', { class: 'primary' }, 'Show my tasks')
    submit.disabled = usable.length === 0
    submit.onclick = async () => {
      const missing = usable.find((each) => each.done.length === 0)
      if (missing) {
        wrong.textContent = `Pick at least one done label for ${missing.name}.`
        return
      }
      submit.disabled = true
      await deps.save({ boards: usable, weekStart })
      submit.disabled = false
    }
    deps.app.replaceChildren(
      el('h1', {}, 'Check the columns'),
      el('p', { class: 'muted' }, 'These are guesses from your boards. Change any that are wrong.'),
      ...drafts.map(({ shape, board }) => boardCard(shape, board)),
      el(
        'label',
        { class: 'field' },
        'Weeks start on',
        select(
          { 'aria-label': 'Weeks start on', onchange: (event: Event) => (weekStart = Number((event.target as HTMLSelectElement).value) as WeekStart) },
          [
            { value: '0', label: 'Sunday' },
            { value: '1', label: 'Monday' }
          ],
          String(weekStart)
        )
      ),
      wrong,
      el(
        'div',
        { class: 'footer' },
        el(
          'button',
          {
            onclick: () => {
              for (const each of usable) kept.set(each.id, each)
              chooseBoards()
            }
          },
          'Back'
        ),
        submit
      )
    )
    scrollTo(0, 0)
  }

  function boardCard(shape: Shape, board: BoardSetup | null): HTMLElement {
    const card = el('section', { class: 'box', 'aria-label': shape.name })
    if (!board) {
      card.append(
        el('strong', {}, shape.name),
        el('p', { class: 'muted' }, 'This board has no status column, so it will be skipped.')
      )
      return card
    }
    const of = (...types: string[]) => shape.columns.filter((each) => types.includes(each.type))
    const field = (label: string, columns: Column[], value: string | null, set: (id: string | null) => void, none = 'None') =>
      el(
        'label',
        { class: 'field' },
        label,
        select(
          { 'aria-label': label, onchange: (event: Event) => set((event.target as HTMLSelectElement).value || null) },
          [...(none ? [{ value: '', label: none }] : []), ...columns.map((each) => ({ value: each.id, label: each.title }))],
          value ?? ''
        )
      )
    const chips = <T,>(title: string, options: { value: T; label: string; color?: string }[], chosen: () => T[], set: (all: T[]) => void) =>
      el(
        'fieldset',
        {},
        el('legend', {}, title),
        ...options.map(({ value, label, color }) =>
          el(
            'label',
            { class: 'chip', color },
            el('input', {
              type: 'checkbox',
              checked: chosen().includes(value),
              onchange: (event: Event) => {
                const on = (event.target as HTMLInputElement).checked
                set(on ? [...chosen(), value] : chosen().filter((each) => each !== value))
              }
            }),
            label
          )
        )
      )
    let expanded = false
    const draw = () => {
      const status = shape.columns.find((each) => each.id === board.status)!
      const labels = status.labels.map((each) => ({ value: each.id, label: each.label, color: each.color }))
      card.replaceChildren(
        el('strong', {}, shape.name),
        field('Status', of('status'), board.status, (id) => {
          board.status = id!
          Object.assign(board, guessLabels(shape.columns.find((each) => each.id === id)))
          draw()
        }, ''),
        chips('Means done', labels, () => board.done, (all) => (board.done = all)),
        field('Due date', of('date', 'timeline'), board.due?.id ?? null, (id) => {
          const type = shape.columns.find((each) => each.id === id)?.type as 'date' | 'timeline'
          board.due = id ? { id, type } : null
        }),
        field('Owner', of('people'), board.owner, (id) => (board.owner = id), 'None, all tasks are mine'),
        el(
          'details',
          { open: expanded, ontoggle: (event: Event) => (expanded = (event.target as HTMLDetailsElement).open) },
          el('summary', {}, 'More options'),
          field('Priority', of('status').filter((each) => each.id !== board.status), board.priority, (id) => (board.priority = id)),
          field('Planned week', of('date'), board.week, (id) => (board.week = id)),
          el(
            'label',
            { class: 'field' },
            'New tasks start as',
            select(
              {
                'aria-label': 'New tasks start as',
                onchange: (event: Event) => {
                  const { value } = event.target as HTMLSelectElement
                  board.start = value === '' ? null : Number(value)
                }
              },
              [{ value: '', label: 'No status' }, ...status.labels.map((each) => ({ value: String(each.id), label: each.label }))],
              board.start === null ? '' : String(board.start)
            )
          ),
          chips('Means on hold', labels, () => board.hold, (all) => (board.hold = all)),
          chips('Groups that mean done', shape.groups.map((each) => ({ value: each.id, label: each.title })), () => board.doneGroups, (all) => (board.doneGroups = all))
        )
      )
    }
    draw()
    return card
  }

  chooseBoards()
}
