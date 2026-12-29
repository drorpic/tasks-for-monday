import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { board, HOME, item, TEAM } from './fixtures'
import { shape } from './monday'
import { guess } from './setup'
import type { Setup } from './setup'
import { findOrca } from './chat'
import { register } from './worker'

type Sent = { url: string; token: string; redirect: unknown; query: string; variables: Record<string, any> }
type Reply = (query: string, variables: Record<string, any>) => unknown
const SETUP: Setup = { boards: [guess(shape(HOME))!, guess(shape(TEAM))!], weekStart: 0 }
const ME = { data: { me: { id: '7', name: 'Sam', teams: [{ id: '50' }] } } }

async function start(reply: Reply, { setup = SETUP as Setup | null, token = 'tok', status = 200, results = {}, printed = '' } = {}) {
  const sent: Sent[] = []
  const ran: string[][] = []
  const host = mockHost({
    secrets: token ? { mondayToken: token } : {},
    storage: setup ? { setup } : {},
    results: { 'secrets.protection': { status: 'os-keyring' }, ...results }
  })
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async (url, init) => {
          const body = JSON.parse(String(init.body))
          sent.push({ url, token: (init.headers as Record<string, string>).Authorization!, redirect: init.redirect, ...body })
          return new Response(JSON.stringify(reply(body.query, body.variables)), { status })
        }, async (args) => (ran.push(args), printed))
    },
    { host }
  )
  return { worker, sent, host, ran }
}

const people = (id: string, kind: string, text: string) => ({ text, persons_and_teams: [{ id, kind }] })
const load: Reply = (query, { board: ids, cursor }) => {
  if (query.includes('me {')) return ME
  if (cursor) return { data: { next_items_page: { cursor: null, items: [item('24', 'g2', { who: people('8', 'person', 'Alex Kim') })] } } }
  if (ids[0] === '100') {
    const items = [
      item('10', 'topics', { s: { index: null, label: null }, t: { to: '2027-01-05T00:00:00Z' } }),
      item('11', 'gd', { s: { index: null, label: null } })
    ]
    return { data: { boards: [board(HOME, 's', items)] } }
  }
  const items = [
    item('21', 'g1', { state: { index: 17, label: 'Not Started' }, due: { date: '2027-01-02' }, prio: { index: 2, label: 'High' }, who: people('7', 'person', 'Sam Lee') }),
    item('22', 'g1', { state: { index: 1, label: 'Shipped' }, due: { date: '' }, week: { date: '2026-12-27' }, who: people('50', 'team', 'Marketing') })
  ]
  return { data: { boards: [board(TEAM, 'state', items, 'next')] } }
}

test('loads the picked boards, follows pages and never returns the token', async () => {
  const { worker, sent } = await start(load)
  const answer = await worker.request('load')
  assert.ok(answer.ok)
  const { tasks, boards, problems } = answer.value
  assert.deepEqual(problems, [])
  assert.deepEqual(boards.map((each) => [each.name, each.hasOwner, each.hasDue]), [['Home', false, true], ['Team plan', true, true]])
  assert.deepEqual(tasks.map((each) => [each.id, each.status, each.due, each.week, each.mine]), [
    ['10', null, '2027-01-05', null, true],
    ['11', null, null, null, true],
    ['21', 17, '2027-01-02', null, true],
    ['22', 1, null, '2026-12-27', true],
    ['24', null, null, null, false]
  ])
  assert.ok(sent.every((each) => each.url === 'https://api.monday.com/v2' && each.redirect === 'error'))
  assert.ok(!JSON.stringify(answer).includes('"tok"'))
})

test('one unreadable board does not hide the others', async () => {
  const { worker } = await start((query, variables) => (variables.board?.[0] === '100' ? { data: { boards: [] } } : load(query, variables)))
  const answer = await worker.request('load')
  assert.ok(answer.ok)
  assert.deepEqual(answer.value.problems, ['Home: monday no longer shows you this board.'])
  assert.equal(answer.value.tasks.length, 3)
})

test('saves a token only after monday accepts it, and forgets everything on disconnect', async () => {
  const bad = await start(() => ({ errors: [{ message: 'Not authenticated' }] }), { token: '', status: 401 })
  assert.equal((await bad.worker.request('connect', { token: 'nope' })).ok, false)
  assert.deepEqual(bad.host.data().secrets, {})
  const good = await start(() => ME, { token: '', setup: null })
  assert.deepEqual(await good.worker.request('connect', { token: ' abc ' }), { ok: true, value: { name: 'Sam', setup: null } })
  assert.deepEqual(good.host.data().secrets, { mondayToken: 'abc' })
  await good.worker.request('saveSetup', SETUP)
  assert.deepEqual(good.host.data().storage, { setup: SETUP })
  await good.worker.request('disconnect')
  assert.deepEqual([good.host.data().secrets, good.host.data().storage], [{}, {}])
})

test('lists boards only, and refuses a broken setup', async () => {
  const raw = [
    { id: '1', name: 'Plan', type: 'board', workspace: null },
    { id: '2', name: 'Subitems of Plan', type: 'sub_items_board', workspace: null },
    { id: '3', name: 'Doc', type: 'document', workspace: { name: 'W' } }
  ]
  const { worker, sent, host } = await start(() => ({ data: { boards: raw } }), { setup: null })
  assert.deepEqual(await worker.request('boards', { find: null }), {
    ok: true,
    value: { boards: [{ id: '1', name: 'Plan', workspace: 'Main workspace' }], more: false }
  })
  await worker.request('boards', { find: '1' })
  assert.deepEqual(sent[1]!.variables, { boards: ['1'] })
  const answer = await worker.request('saveSetup', { ...SETUP, boards: [{ ...SETUP.boards[0]!, done: [] }] })
  assert.equal(answer.ok, false)
  assert.deepEqual(host.data().storage, {})
})

test('edits only picked boards', async () => {
  const { worker, sent } = await start(() => ({ data: { change_multiple_column_values: { id: '10' } } }))
  await worker.request('setStatus', { board: '200', id: '21', status: 1 })
  assert.deepEqual([sent[0]!.variables.board, JSON.parse(sent[0]!.variables.values)], ['200', { state: { index: 1 } }])
  await worker.request('setStatus', { board: '100', id: '10', status: null })
  assert.deepEqual(JSON.parse(sent[1]!.variables.values), { s: null })
  assert.equal((await worker.request('setStatus', { board: '999', id: '1', status: 1 })).ok, false)
  assert.equal((await worker.request('add', { board: '999', name: 'x', due: null, group: null })).ok, false)
  assert.equal(sent.length, 2)
})

test('a new task fills in the mapped columns', async () => {
  const { worker, sent } = await start((query) => (query.includes('create_item') ? { data: { create_item: { id: '5' } } } : ME))
  await worker.request('add', { board: '200', name: 'Ship it', due: '2027-01-05', group: 'g2' })
  assert.equal(sent[1]!.variables.group, 'g2')
  assert.deepEqual(JSON.parse(sent[1]!.variables.values), {
    state: { index: 17 }, who: { personsAndTeams: [{ id: 7, kind: 'person' }] },
    due: { date: '2027-01-05' }, week: { date: '2027-01-03' }
  })
  await worker.request('add', { board: '100', name: 'Rest', due: '2027-01-05', group: 'topics' })
  assert.deepEqual(JSON.parse(sent[3]!.variables.values), { s: { index: 17 }, t: { from: '2027-01-05', to: '2027-01-05' } })
})

test('shows an error monday sends with a 200', async () => {
  const { worker } = await start(() => ({ errors: [{ message: 'Item not found' }], data: {} }))
  const answer = await worker.request('setStatus', { board: '200', id: '1', status: 1 })
  assert.ok(!answer.ok && answer.message.includes('Item not found'))
})

test('sends the confirmed message to the chosen agent in the named workspace', async () => {
  const results = {
    'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'Main', terminals: [] },
    'agent.launch': ({ agent }: { agent: string }) => {
      if (agent === 'gemini') throw hostError('action_failed')
      return { terminalId: 't1' }
    }
  }
  const { worker, host, sent, ran } = await start(() => ({}), { results })
  assert.deepEqual(await worker.request('workspaces'), { ok: true, value: { open: 'w1', list: [{ id: 'w1', name: 'Main' }] } })
  const send = (agent: string, prompt: string) => worker.request('send', { workspace: 'w1', agent: agent as 'codex', surface: 'terminal', prompt })
  assert.deepEqual(await send('codex', 'Line one\r\nLine\u001b[A two\u0003\n'), { ok: true, value: 'terminal' })
  assert.deepEqual(host.callsOf('agent.launch'), [{ workspaceId: 'w1', agent: 'codex', prompt: 'Line one\nLine[A two' }])
  assert.equal((await send('codex', ' \n ')).ok, false)
  assert.equal((await send('toString', 'hi')).ok, false)
  assert.equal(host.callsOf('agent.launch').length, 1)
  const failed = await send('gemini', 'hi')
  assert.ok(!failed.ok && failed.message.includes('Gemini'))
  assert.equal(sent.length, 0, 'monday is not touched')
  assert.equal(ran.length, 0, 'a terminal needs no command')
})

test('opens a chat through Orca\'s command, and says where it landed', async () => {
  const chat = { workspace: 'r1::/some folder', agent: 'claude', surface: 'chat', prompt: '--focus $(x)\nTwo' } as const
  const opened = (kind: string) => ({ printed: JSON.stringify({ ok: true, result: { outcome: { kind } } }) })
  const { worker, host, ran } = await start(() => ({}), opened('structured'))
  assert.deepEqual(await worker.request('send', chat), { ok: true, value: 'chat' })
  assert.deepEqual(ran, [[
    'agent', 'launch', '--agent', 'claude', '--worktree=id:r1::/some folder', '--surface', 'chat',
    '--prompt=--focus $(x)\nTwo', '--json'
  ]])
  assert.equal(host.callsOf('agent.launch').length, 0, 'never both')
  for (const workspace of ['identity:wt2:local:1', 'folder:2']) await worker.request('send', { ...chat, workspace })
  assert.deepEqual(ran.slice(1).map((args) => args[4]), ['--worktree=identity:wt2:local:1', '--worktree=folder:2'])
  const fallback = await start(() => ({}), opened('terminal'))
  assert.deepEqual(await fallback.worker.request('send', chat), { ok: true, value: 'terminal' })
  for (const printed of ['', '{"ok":false,"error":{"code":"x","message":"No chat here"}}']) {
    const { worker: failing, host: untouched } = await start(() => ({}), { printed })
    const answer = await failing.request('send', chat)
    assert.ok(!answer.ok && answer.message.includes('Check your open chats') && answer.message.includes(printed && 'No chat here'))
    assert.equal(untouched.callsOf('agent.launch').length, 0, 'a failure never starts a second agent')
  }
})

test('finds the command only inside Orca', () => {
  const mac = '/Applications/Orca.app/Contents/Resources/bin/orca'
  const helper = '/Applications/Orca.app/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper'
  assert.equal(findOrca(helper, false, (path) => path === mac), mac)
  assert.equal(findOrca('/opt/Orca/orca', false, (path) => path === '/opt/Orca/resources/bin/orca'), '/opt/Orca/resources/bin/orca')
  assert.equal(findOrca('/opt/Orca/orca', false, (path) => path === '/usr/bin/orca'), null)
})

test('lists the workspaces to pick from, with the open one named', async () => {
  const W = (id: string, name: string, project: string | null, hostId = 'local') =>
    ({ id, name, project, hostId, kind: 'worktree', path: '/x', branch: null })
  const results = {
    'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'Main', terminals: [] },
    'workspace.list': { workspaces: [W('w2', 'main', 'Shop'), W('w1', 'Main', null), W('w3', 'Ads', 'Ads'), W('w4', 'Far', null, 'runtime:9')], truncated: false }
  }
  const { worker } = await start(() => ({}), { results })
  assert.deepEqual(await worker.request('workspaces'), {
    ok: true,
    value: { open: 'w1', list: [{ id: 'w3', name: 'Ads' }, { id: 'w1', name: 'Main' }, { id: 'w2', name: 'Shop · main' }] }
  })
})

test('needs a workspace', async () => {
  const { worker } = await start(() => ({}), { results: { 'workspace.readContext': null, 'workspace.list': { workspaces: [], truncated: false } } })
  const answer = await worker.request('workspaces')
  assert.ok(!answer.ok && answer.message.includes('Open a workspace'))
})
