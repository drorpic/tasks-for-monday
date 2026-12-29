// Plugins can only start agents in terminals, so a chat goes through Orca's own command.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Notice } from './monday'

/** Runs Orca's command and gives back what it printed, also when it failed. */
export type RunOrca = (args: string[]) => Promise<string>
export type Opened = 'chat' | 'terminal'

/**
 * The command inside the Orca app that runs this plugin. PATH is never searched:
 * on Linux, `orca` there is often the screen reader.
 */
export function findOrca(from: string, windows: boolean, exists: (path: string) => boolean): string | null {
  const name = windows ? 'orca.exe' : 'orca'
  for (let folder = dirname(from); ; folder = dirname(folder)) {
    for (const resources of ['Resources', 'resources']) {
      const path = join(folder, resources, 'bin', name)
      if (exists(path)) return path
    }
    if (folder === dirname(folder)) break
  }
  const usual = '/Applications/Orca.app/Contents/Resources/bin/orca'
  return !windows && exists(usual) ? usual : null
}

export const runOrca: RunOrca = (args) =>
  new Promise((resolve, reject) => {
    const command = findOrca(process.execPath, process.platform === 'win32', existsSync)
    if (!command) return reject(new Notice('Orca\'s command was not found, so no chat was opened. Choose Terminal instead.'))
    // No shell, so nothing in a task name can run as a command.
    execFile(command, args, { timeout: 45_000, windowsHide: true }, (_, stdout) => resolve(stdout))
  })

type Reply = { ok?: boolean; result?: { outcome?: { kind?: string } }; error?: { code?: string; message?: string } }

/** Orca hands plugins ids like `identity:…` or `folder:…`, which already are selectors, or a bare `repo::path`. */
const selector = (id: string) => (/^(identity|folder):/.test(id) ? id : `id:${id}`)

export async function openChat(
  run: RunOrca,
  input: { workspace: string; agent: string; prompt: string },
  label: string,
  log: (text: string) => void
): Promise<Opened> {
  const printed = await run([
    'agent', 'launch', '--agent', input.agent, `--worktree=${selector(input.workspace)}`, '--surface', 'chat',
    // With "=", a message that starts with dashes is not read as an option.
    `--prompt=${input.prompt}`, '--json'
  ])
  let reply: Reply = {}
  try {
    reply = JSON.parse(printed) as Reply
  } catch {
    // No readable answer: handled as a failure below.
  }
  if (reply.ok && reply.result?.outcome) return reply.result.outcome.kind === 'structured' ? 'chat' : 'terminal'
  log(`agent launch failed: ${reply.error?.code ?? 'no answer'}`)
  const why = reply.error?.message ? ` (${reply.error.message.slice(0, 200)})` : ''
  // The chat may have opened before the failure, so a blind retry could open two.
  throw new Notice(`Orca could not confirm a ${label} chat opened${why}. Check your open chats, then try again or choose Terminal.`)
}
