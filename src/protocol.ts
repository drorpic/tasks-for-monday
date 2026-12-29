// The panel <-> worker contract. The token goes in once with 'connect' and never comes back.
import type { Opened } from './chat'
import type { Setup, Shape, WeekStart } from './setup'

export type Task = {
  id: string
  /** monday's board id. */
  board: string
  name: string
  url: string
  /** monday's group id. */
  group: string
  /** The status label's id; null when it has none. */
  status: number | null
  statusLabel: string
  priority: string | null
  due: string | null
  week: string | null
  owners: string
  /** Assigned to the token's person or their team, or on a board with no owner column. */
  mine: boolean
}
export type Status = { id: number; label: string; color: string }
export type Board = {
  id: string
  name: string
  groups: { id: string; title: string }[]
  statuses: Status[]
  done: number[]
  hold: number[]
  doneGroups: string[]
  hasOwner: boolean
  hasDue: boolean
}
export type Snapshot = {
  boards: Board[]
  /** Done tasks too: the panel hides them but counts them for progress. */
  tasks: Task[]
  weekStart: WeekStart
  /** Boards that could not be read, or only in part. */
  problems: string[]
}
export type BoardChoice = { id: string; name: string; workspace: string }
/** Failures are answers, so their message reaches the panel as written. */
export type Answer<T> = { ok: true; value: T } | { ok: false; message: string; signedOut?: boolean }

export const AGENTS = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot'
} as const
export type Agent = keyof typeof AGENTS

declare module 'orca' {
  interface PluginRequests {
    status: { output: Answer<{ connected: boolean; setup: Setup | null }> }
    connect: { input: { token: string }; output: Answer<{ name: string; setup: Setup | null }> }
    /** Forgets the token and the setup. */
    disconnect: { output: Answer<null> }
    /** The boards used most recently, or the one `find` names. */
    boards: { input: { find: string | null }; output: Answer<{ boards: BoardChoice[]; more: boolean }> }
    inspect: { input: { boards: string[] }; output: Answer<Shape[]> }
    saveSetup: { input: Setup; output: Answer<null> }
    load: { output: Answer<Snapshot> }
    setStatus: { input: { board: string; id: string; status: number | null }; output: Answer<null> }
    add: {
      input: { board: string; name: string; due: string | null; group: string | null }
      output: Answer<{ id: string }>
    }
    /** Where an agent can start, and the id of the one open in Orca now. */
    workspaces: { output: Answer<{ open: string | null; list: { id: string; name: string }[] }> }
    /** Starts a new agent with the prompt the person confirmed. */
    send: {
      input: { workspace: string; agent: Agent; surface: Opened; prompt: string }
      /** Where it opened: Orca may use a terminal when a chat is not possible. */
      output: Answer<Opened>
    }
  }
}
