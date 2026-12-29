import type { OrcaWorkerApi } from 'orca/worker'
import { openChat, runOrca } from './chat'
import type { RunOrca } from './chat'
import {
  ADD, BOARDS, boardView, call, choices, columnsOf, FIND, INSPECT, LOAD, ME, MORE, newItemValues, Notice, SET_STATUS,
  shape, task
} from './monday'
import type { Fetch, RawBoard, RawChoice, RawItem, RawMe, RawPage, RawShape } from './monday'
import { plain, PROMPT_LIMIT } from './prompt'
import { AGENTS } from './protocol'
import type { Answer, Board, Task } from './protocol'
import { MAX_BOARDS, readSetup } from './setup'
import type { BoardSetup, Setup } from './setup'

const TOKEN = 'mondayToken'
const SETUP = 'setup'
const PAGE = 500
const MAX_PAGES = 4
const CHOICES_PAGE = 100
const MAX_CHOICE_PAGES = 5

async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    // Anything unexpected stays generic, so no request detail can leak into the panel.
    return error instanceof Notice
      ? { ok: false, message: error.message, signedOut: error.signedOut }
      : { ok: false, message: 'Something went wrong. Refresh and try again.' }
  }
}

export function register(orca: OrcaWorkerApi, request: Fetch, run: RunOrca): void {
  async function token(): Promise<string> {
    const value = await orca.secrets.get(TOKEN)
    if (!value) throw new Notice('Connect monday first.', true)
    return value
  }
  async function savedSetup(): Promise<Setup | null> {
    return readSetup(await orca.storage.get(SETUP))
  }
  async function setup(): Promise<Setup> {
    const value = await savedSetup()
    if (!value) throw new Notice('Choose your boards first.')
    return value
  }
  /** Edits reach only boards the person picked. */
  async function picked(id: string): Promise<{ board: BoardSetup; all: Setup }> {
    const all = await setup()
    const board = all.boards.find((each) => each.id === id)
    if (!board) throw new Notice('That board is not one you picked.')
    return { board, all }
  }

  async function readBoard(
    saved: string,
    board: BoardSetup,
    me: RawMe['me'],
    signal: AbortSignal
  ): Promise<{ view: Board; tasks: Task[]; partial: boolean }> {
    const columns = columnsOf(board)
    const variables = { board: [board.id], columns, status: [board.status], limit: PAGE }
    const { boards } = await call<{ boards: (RawBoard | null)[] }>(request, saved, LOAD, variables, signal)
    const raw = boards[0]
    if (!raw) throw new Notice('monday no longer shows you this board.')
    if (!raw.columns[0]) throw new Notice('Its status column is gone. Open Boards and columns to pick another.')
    const items: RawItem[] = [...raw.items_page.items]
    let cursor = raw.items_page.cursor
    for (let page = 1; cursor && page < MAX_PAGES; page++) {
      const more: { next_items_page: RawPage } = await call(request, saved, MORE, { cursor, columns, limit: PAGE }, signal)
      items.push(...more.next_items_page.items)
      cursor = more.next_items_page.cursor
    }
    return { view: boardView(board, raw), tasks: items.map((each) => task(board, each, me)), partial: Boolean(cursor) }
  }

  orca.panels.handle('status', () =>
    answer(async () => ({ connected: Boolean(await orca.secrets.get(TOKEN)), setup: await savedSetup() }))
  )

  orca.panels.handle('connect', (input, { signal }) =>
    answer(async () => {
      const value = input.token.trim()
      if (!value || /\s/.test(value)) throw new Notice('That does not look like a monday token.')
      const { status } = await orca.host.call('secrets.protection')
      if (status !== 'os-keyring') throw new Notice('Unlock your system keychain, then connect again.')
      const { me } = await call<RawMe>(request, value, ME, {}, signal)
      await orca.secrets.set(TOKEN, value)
      return { name: me.name, setup: await savedSetup() }
    })
  )

  orca.panels.handle('disconnect', () =>
    answer(async () => {
      await orca.secrets.delete(TOKEN)
      await orca.storage.delete(SETUP)
      return null
    })
  )

  orca.panels.handle('boards', ({ find }, { signal }) =>
    answer(async () => {
      const saved = await token()
      if (find !== null) {
        const { boards } = await call<{ boards: RawChoice[] }>(request, saved, FIND, { boards: [find] }, signal)
        return { boards: choices(boards), more: false }
      }
      const all: RawChoice[] = []
      for (let page = 1; page <= MAX_CHOICE_PAGES; page++) {
        const variables = { page, limit: CHOICES_PAGE }
        const { boards } = await call<{ boards: RawChoice[] }>(request, saved, BOARDS, variables, signal)
        all.push(...boards)
        if (boards.length < CHOICES_PAGE) return { boards: choices(all), more: false }
      }
      return { boards: choices(all), more: true }
    })
  )

  orca.panels.handle('inspect', (input, { signal }) =>
    answer(async () => {
      if (input.boards.length > MAX_BOARDS) throw new Notice(`Pick up to ${MAX_BOARDS} boards.`)
      const variables = { boards: input.boards }
      const { boards } = await call<{ boards: RawShape[] }>(request, await token(), INSPECT, variables, signal)
      const shapes = boards.map(shape)
      return input.boards.flatMap((id) => shapes.find((each) => each.id === id) ?? [])
    })
  )

  orca.panels.handle('saveSetup', (input) =>
    answer(async () => {
      const value = readSetup(input)
      if (!value) throw new Notice('Pick a status column and at least one done label for each board.')
      await orca.storage.set(SETUP, value)
      return null
    })
  )

  orca.panels.handle('load', (_, { signal }) =>
    answer(async () => {
      const saved = await token()
      const { boards, weekStart } = await setup()
      const { me } = await call<RawMe>(request, saved, ME, {}, signal)
      const results = await Promise.allSettled(boards.map((each) => readBoard(saved, each, me, signal)))
      const views: Board[] = []
      const tasks: Task[] = []
      const problems: string[] = []
      results.forEach((result, place) => {
        const { name } = boards[place]!
        if (result.status === 'fulfilled') {
          views.push(result.value.view)
          tasks.push(...result.value.tasks)
          if (result.value.partial) problems.push(`${name}: only the first ${PAGE * MAX_PAGES} items are shown.`)
          return
        }
        const known = result.reason instanceof Notice ? result.reason : null
        if (known?.signedOut) throw known
        problems.push(`${name}: ${known?.message ?? 'could not be read.'}`)
      })
      return { boards: views, tasks, weekStart, problems }
    })
  )

  orca.panels.handle('setStatus', (input, { signal }) =>
    answer(async () => {
      const { board } = await picked(input.board)
      // null clears the column, which undoing a first status needs; an empty label does not.
      const values = JSON.stringify({ [board.status]: input.status === null ? null : { index: input.status } })
      await call(request, await token(), SET_STATUS, { board: board.id, item: input.id, values }, signal)
      return null
    })
  )

  orca.panels.handle('add', (input, { signal }) =>
    answer(async () => {
      const { board, all } = await picked(input.board)
      const name = input.name.trim()
      if (!name) throw new Notice('Give the task a name.')
      const saved = await token()
      const { me } = await call<RawMe>(request, saved, ME, {}, signal)
      const values = newItemValues(board, input.due, me.id, all.weekStart)
      const variables = { board: board.id, group: input.group, name, values }
      const { create_item } = await call<{ create_item: { id: string } }>(request, saved, ADD, variables, signal)
      return { id: create_item.id }
    })
  )

  orca.panels.handle('workspaces', () =>
    answer(async () => {
      const [open, listed] = await Promise.all([
        orca.host.call('workspace.readContext'),
        // Without the list, the open workspace is still a choice.
        orca.host.call('workspace.list').catch(() => ({ workspaces: [] }))
      ])
      const list = listed.workspaces
        // One on another Orca server cannot be reached with this computer's command.
        .filter((each) => !each.hostId?.startsWith('runtime:'))
        .map(({ id, name, project }) => ({ id, name: project && project !== name ? `${project} · ${name}` : name }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const now = open?.workspaceId ?? null
      if (now && !list.some((each) => each.id === now)) list.unshift({ id: now, name: open!.displayName })
      if (list.length === 0) throw new Notice('Open a workspace in Orca first.')
      return { open: now, list }
    })
  )

  orca.panels.handle('send', (input) =>
    answer(async () => {
      if (!Object.hasOwn(AGENTS, input.agent)) throw new Notice('Pick an agent.')
      const prompt = plain(input.prompt).trim()
      if (!prompt) throw new Notice('Write a message for the agent.')
      if (prompt.length > PROMPT_LIMIT) throw new Notice('That message is too long.')
      if (input.surface === 'chat') {
        return openChat(run, { ...input, prompt }, AGENTS[input.agent], (text) => orca.log(text))
      }
      try {
        await orca.host.call('agent.launch', { workspaceId: input.workspace, agent: input.agent, prompt })
      } catch (error) {
        orca.log(`agent.launch failed: ${(error as { code?: string }).code ?? 'unknown'}`)
        // The agent may have started before the failure, so a blind retry could start two.
        throw new Notice(
          `Orca could not confirm ${AGENTS[input.agent]} started. Is it installed? Check your open agents before sending again.`
        )
      }
      return 'terminal' as const
    })
  )
}

export default function activate(orca: OrcaWorkerApi): void {
  register(orca, fetch, runOrca)
}
