// Runs the real panel in headless Chrome against a stand-in worker. No network, no monday.
// Screenshots land in .orca/shots (ignored by Git).
import { mkdirSync, readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const file = (path) => new URL(`../${path}`, import.meta.url).pathname
const shots = file('.orca/shots')
let browser, js
const css = readFileSync(file('src/panel/style.css'), 'utf8')

before(async () => {
  mkdirSync(shots, { recursive: true })
  const out = await build({ entryPoints: [file('src/panel/panel.ts')], bundle: true, write: false, format: 'iife' })
  js = out.outputFiles[0].text
  browser = await chromium.launch({ channel: 'chrome', headless: true })
})
after(() => browser?.close())

const GROUPS = { 'Email Marketing': 'g0', 'Paid Ads': 'g1', 'New Year promotion, long name': 'g2', 'Social Media': 'g3' }
const LABELS = { 'In Progress': 0, Done: 1, 'Not Started': 17, 'On Hold': 3 }
const T = (id, name, group, due, week, status, priority = null, mine = true, owners = 'Sam Lee') => ({
  id, board: group === 'Home' ? '100' : '200', name, group: group === 'Home' ? 'topics' : GROUPS[group], due, week,
  status: status ? LABELS[status] : null, statusLabel: status ?? '', priority, mine,
  owners: group === 'Home' ? '' : owners, url: `https://example.monday.com/${id}`
})
const tasks = [
  T('1', 'Write the January launch plan', 'Email Marketing', '2026-12-21', null, 'Not Started', 'High'),
  T('2', 'Review the print proofs', 'Paid Ads', '2026-12-28', null, 'In Progress', 'High'),
  T('3', 'Book train tickets', 'Home', '2026-12-28', null, null),
  T('4', 'Set the budgets for next season, including the smaller markets', 'New Year promotion, long name', null, '2026-12-27', 'Not Started', 'Medium'),
  T('5', 'Send the final artwork', 'Paid Ads', '2027-01-05', null, 'Not Started', 'Low'),
  T('6', 'Paused idea', 'Paid Ads', null, null, 'On Hold'),
  T('7', '<img src=x onerror=alert(1)> plan', 'Social Media', '2026-12-29', null, 'In Progress', null, false, 'Alex Kim'),
  T('8', 'Finished ad', 'Paid Ads', '2026-12-01', null, 'Done'),
  T('9', 'Another finished ad', 'Paid Ads', null, null, 'Done', null, false, 'Alex Kim')
]
const COLOR = { 'In Progress': '#fdab3d', Done: '#00c875', 'Not Started': '#757575', 'On Hold': '#9aadbd' }
const statuses = Object.entries(LABELS).map(([label, id]) => ({ id, label, color: COLOR[label] }))
const groups = Object.entries(GROUPS).map(([title, id]) => ({ id, title }))
const homeGroups = [{ id: 'topics', title: 'Group Title' }, { id: 'gd', title: 'Done' }]
const snapshot = {
  tasks, weekStart: 0, problems: [],
  boards: [
    { id: '100', name: 'Home', groups: homeGroups, statuses, done: [1], hold: [], doneGroups: ['gd'], hasOwner: false, hasDue: true },
    { id: '200', name: 'Marketing plan', groups, statuses, done: [1], hold: [3], doneGroups: [], hasOwner: true, hasDue: true }
  ]
}
const labels = statuses.map((each) => ({ ...each, done: each.label === 'Done' }))
const C = (id, title, type, all = []) => ({ id, title, type, labels: all })
const shapes = {
  100: { id: '100', name: 'Home', groups: homeGroups, columns: [C('s', 'Status', 'status', labels), C('d', 'Due', 'date')] },
  200: { id: '200', name: 'Marketing plan', groups, columns: [
    C('state', 'Status', 'status', labels), C('prio', 'Priority', 'status', [{ id: 2, label: 'High', color: '#df2f4a', done: false }]),
    C('due', 'Due Date', 'date'), C('week', 'Week Due', 'date'), C('who', 'Owner', 'people')] },
  300: { id: '300', name: 'Office supplies', groups: [], columns: [] }
}
const saved = { weekStart: 0, boards: [
  { id: '100', name: 'Home', status: 's', done: [1], hold: [3], start: 17, due: { id: 'd', type: 'date' }, owner: null, priority: null, week: null, doneGroups: ['gd'] },
  { id: '200', name: 'Marketing plan', status: 'state', done: [1], hold: [3], start: 17, due: { id: 'due', type: 'date' }, owner: 'who', priority: 'prio', week: 'week', doneGroups: [] }
] }
const choices = [['200', 'Marketing plan', 'Marketing'], ['100', 'Home', 'Main workspace'], ['300', 'Office supplies', 'Operations']]
  .map(([id, name, workspace]) => ({ id, name, workspace }))

async function open(t, { theme = 'dark', connected = true, refuse = false, setup = saved } = {}) {
  const context = await browser.newContext({ viewport: { width: 350, height: 760 }, deviceScaleFactor: 2, timezoneId: 'Asia/Jerusalem' })
  t.after(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.clock.install({ time: new Date('2026-12-28T10:00:00+02:00') })
  await page.route('https://panel.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html class="${theme}"><style>:root.dark{--orca-background:#202124;--orca-foreground:#f1f1f1}</style><style>${css}</style><body><main id="app"></main><div id="toast" hidden></div></body></html>`
  }))
  await page.goto('https://panel.test/')
  await page.evaluate(({ snapshot, connected, refuse, setup, shapes, choices }) => {
    window.sent = []
    window.opened = []
    const ok = (value) => ({ ok: true, value })
    window.orca = {
      shell: { openExternal: async (url) => window.opened.push(url) },
      plugin: {
        request: async (name, input) => {
          if (name === 'status') return ok({ connected, setup })
          if (name === 'load') return ok(structuredClone(snapshot))
          if (name === 'workspaces') return ok({ open: 'w1', list: [{ id: 'w2', name: 'Shop' }, { id: 'w1', name: 'Main' }] })
          if (name === 'boards') return ok(input.find ? { boards: [{ id: input.find, name: 'Linked board', workspace: 'W' }], more: false } : { boards: choices, more: false })
          if (name === 'inspect') return ok(input.boards.flatMap((id) => shapes[id] ?? []))
          window.sent.push([name, input])
          if (refuse) return { ok: false, message: 'monday said: no' }
          return ok(name === 'send' ? (input.agent === 'gemini' ? 'terminal' : input.surface) : name === 'add' ? { id: '99' } : name === 'connect' ? { name: 'Sam', setup: null } : null)
        }
      }
    }
  }, { snapshot, connected, refuse, setup, shapes, choices })
  await page.addScriptTag({ content: js })
  return page
}
const sent = (page) => page.evaluate(() => window.sent)

test('switches between my tasks and all tasks, and remembers it', async (t) => {
  const page = await open(t)
  await page.getByText('6 open tasks').waitFor()
  assert.equal(await page.getByText('Alex Kim').count(), 0)
  await page.screenshot({ path: `${shots}/mine-dark.png` })
  await page.getByRole('button', { name: 'All tasks' }).click()
  await page.getByText('7 open tasks').waitFor()
  await page.getByText('Alex Kim').waitFor()
  assert.equal(await page.locator('#list img').count(), 0, 'a task name is never markup')
  await page.screenshot({ path: `${shots}/all-dark.png` })
  assert.match(await page.evaluate(() => localStorage.getItem('view')), /"scope":"all"/)
})

test('the circle marks a task done and Undo restores it', async (t) => {
  const page = await open(t)
  await page.getByRole('button', { name: 'Mark done: Review the print proofs' }).click()
  await page.clock.runFor(400)
  await page.getByText('Done: Review the print proofs').waitFor()
  assert.equal(await page.locator('[data-task="2"]').count(), 0)
  await page.screenshot({ path: `${shots}/undo-dark.png` })
  await page.getByRole('button', { name: 'Refresh' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.locator('[data-task="2"]').waitFor()
  assert.deepEqual(await sent(page), [
    ['setStatus', { board: '200', id: '2', status: 1 }],
    ['setStatus', { board: '200', id: '2', status: 0 }]
  ])
})

test('changes a status, and puts it back when monday refuses', async (t) => {
  const page = await open(t, { refuse: true, theme: 'light' })
  const status = page.getByLabel('Status of Write the January launch plan')
  await status.selectOption({ label: 'In Progress' })
  await page.getByText('monday said: no').waitFor()
  assert.equal(await status.inputValue(), '17')
  await page.screenshot({ path: `${shots}/refused-light.png` })
})

test('searches, opens a task and adds one', async (t) => {
  const page = await open(t)
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByLabel('Search tasks').fill('paused')
  await page.getByText('1 open task', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Paused idea', exact: true }).click()
  await page.getByRole('button', { name: 'Open in monday' }).click()
  assert.deepEqual(await page.evaluate(() => window.opened), ['https://example.monday.com/6'])
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('button', { name: 'Add a task' }).click()
  await page.getByLabel('Task name').fill('Order frames')
  await page.locator('#add').getByLabel('Board').selectOption({ label: 'Marketing plan' })
  await page.locator('#add').getByLabel('Group').selectOption('g1')
  await page.getByLabel('Due').selectOption('next-week')
  await page.screenshot({ path: `${shots}/add-dark.png` })
  await page.getByLabel('Task name').press('Enter')
  await page.getByText('Added: Order frames').waitFor()
  assert.deepEqual(await sent(page), [['add', { board: '200', name: 'Order frames', due: '2027-01-03', group: 'g1' }]])
})

test('arranges by group, in board order, and remembers it', async (t) => {
  const page = await open(t)
  await page.getByLabel('Arrange tasks').selectOption('group')
  const headings = () => page.locator('.heading strong').allTextContents()
  assert.deepEqual(await headings(), ['Home', 'Email Marketing', 'Paid Ads', 'New Year promotion, long name'])
  await page.screenshot({ path: `${shots}/group-dark.png` })
  const paidAds = page.locator('section').filter({ hasText: 'Paid Ads' })
  assert.deepEqual(await paidAds.locator('.title').allTextContents(), ['Review the print proofs', 'Send the final artwork', 'Paused idea'])
  await page.getByRole('button', { name: /^Paid Ads/ }).click()
  assert.equal(await paidAds.locator('.title').count(), 0)
  await page.getByRole('button', { name: 'All tasks' }).click()
  assert.ok((await headings()).includes('Social Media'))
  const view = JSON.parse(await page.evaluate(() => localStorage.getItem('view')))
  assert.deepEqual([view.view, view.closedGroups], ['group', ['200/g1']])
  await page.getByLabel('Arrange tasks').selectOption('date')
  assert.ok((await headings()).includes('Overdue'))
})

test('group progress counts what is left, by scope, and moves when a task is done', async (t) => {
  const page = await open(t)
  await page.getByLabel('Arrange tasks').selectOption('group')
  const paidAds = page.locator('section').filter({ hasText: 'Paid Ads' })
  const state = async () => [
    await paidAds.locator('.left').textContent(),
    await paidAds.locator('.bar i').evaluate((node) => node.style.width)
  ]
  assert.deepEqual(await state(), ['3 of 4 left', '25%'])
  await page.getByRole('button', { name: 'All tasks' }).click()
  assert.deepEqual(await state(), ['3 of 5 left', '40%'])
  await page.screenshot({ path: `${shots}/progress-dark.png` })
  await page.getByRole('button', { name: 'Mark done: Review the print proofs' }).click()
  await page.clock.runFor(400)
  await page.getByText('Done: Review the print proofs').waitFor()
  assert.deepEqual(await state(), ['2 of 5 left', '60%'])
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByLabel('Search tasks').fill('paused')
  assert.deepEqual(await state(), ['2 of 5 left', '60%'], 'a search does not change progress')
})

test('first run: connect, pick boards, check columns, see tasks', async (t) => {
  const page = await open(t, { connected: false, setup: null })
  await page.getByLabel('monday API token').fill('abc')
  await page.screenshot({ path: `${shots}/connect-dark.png` })
  await page.getByRole('button', { name: 'Connect' }).click()
  const next = page.getByRole('button', { name: /^Continue/ })
  await page.getByLabel(/^Marketing plan/).check()
  await page.getByLabel(/^Home/).check()
  await page.getByLabel(/^Office supplies/).check()
  await page.screenshot({ path: `${shots}/boards-dark.png` })
  await next.click()
  const plan = page.getByRole('region', { name: 'Marketing plan' })
  assert.equal(await plan.getByLabel('Status', { exact: true }).inputValue(), 'state')
  assert.equal(await plan.getByLabel('Due date').inputValue(), 'due')
  await page.getByText('no status column').waitFor()
  await page.screenshot({ path: `${shots}/columns-dark.png` })
  const doneLabels = plan.getByRole('group', { name: 'Means done' })
  await doneLabels.getByLabel('Done').uncheck()
  await page.getByRole('button', { name: 'Show my tasks' }).click()
  await page.getByText('Pick at least one done label for Marketing plan.').waitFor()
  assert.deepEqual((await sent(page)).filter(([name]) => name === 'saveSetup'), [])
  await doneLabels.getByLabel('Done').check()
  await plan.getByText('More options').click()
  await plan.getByLabel('Planned week').selectOption('')
  await page.screenshot({ path: `${shots}/columns-open-dark.png`, fullPage: true })
  await page.getByLabel('Weeks start on').selectOption('0')
  await page.getByRole('button', { name: 'Show my tasks' }).click()
  await page.getByText('6 open tasks').waitFor()
  const [, value] = (await sent(page)).find(([name]) => name === 'saveSetup')
  assert.deepEqual(value, { weekStart: 0, boards: [{ ...saved.boards[1], week: null }, saved.boards[0]] })
})

test('finds a board by its link, and Back keeps choices', async (t) => {
  const page = await open(t, { setup: null })
  await page.getByLabel(/^Home/).check()
  await page.getByLabel('Search boards or paste a link').fill('https://acme.monday.com/boards/777/views/1')
  await page.getByLabel(/^Linked board/).waitFor()
  await page.getByLabel('Search boards or paste a link').fill('')
  await page.getByRole('button', { name: 'Continue with 1' }).click()
  await page.getByLabel('Due date').selectOption('')
  await page.getByRole('button', { name: 'Back' }).click()
  assert.ok(await page.getByLabel(/^Home/).isChecked())
  await page.getByRole('button', { name: 'Continue with 1' }).click()
  assert.equal(await page.getByLabel('Due date').inputValue(), '', 'a choice survives Back')
})

test('changing boards later starts from the saved ones, and Cancel changes nothing', async (t) => {
  const page = await open(t, { theme: 'light' })
  await page.getByRole('button', { name: 'Boards and account' }).click()
  await page.getByRole('button', { name: 'Boards and columns' }).click()
  assert.ok(await page.getByLabel(/^Marketing plan/).isChecked())
  await page.screenshot({ path: `${shots}/boards-light.png` })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByText('6 open tasks').waitFor()
  assert.deepEqual(await sent(page), [])
})

test('sends a task to an agent only after the message is confirmed', async (t) => {
  const page = await open(t)
  await page.getByRole('button', { name: 'Review the print proofs', exact: true }).click()
  const button = page.getByRole('button', { name: 'Send to agent' })
  await button.click()
  const message = page.getByLabel('Message to the agent')
  assert.match(await message.inputValue(), /Task: Review the print proofs\nBoard: Marketing plan\nGroup: Paid Ads/)
  await page.screenshot({ path: `${shots}/send-dark.png` })
  await message.press('Escape')
  assert.equal(await message.count(), 0)
  assert.deepEqual(await sent(page), [], 'nothing is sent before Start agent')
  await button.click()
  await message.fill('My own words')
  await page.getByRole('button', { name: 'Refresh' }).click()
  assert.equal(await message.inputValue(), 'My own words', 'a refresh keeps the draft')
  await page.getByLabel('Agent', { exact: true }).selectOption('codex')
  await page.getByRole('button', { name: 'Start agent' }).click()
  await page.getByText('Codex started in Main').waitFor()
  assert.deepEqual(await sent(page), [['send', { workspace: 'w1', agent: 'codex', surface: 'chat', prompt: 'My own words' }]])
  await button.click()
  const place = page.getByLabel('Workspace')
  assert.equal(await place.inputValue(), 'w1', 'starts on the open one')
  await place.selectOption({ label: 'Shop' })
  await page.getByRole('button', { name: 'Start agent' }).click()
  await page.getByText('Codex started in Shop').waitFor()
  assert.equal((await sent(page)).at(-1)[1].workspace, 'w2')
  // Orca may use a terminal instead, and the choice of surface is remembered.
  await button.click()
  await page.getByLabel('Agent', { exact: true }).selectOption('gemini')
  await page.getByRole('button', { name: 'Start agent' }).click()
  await page.getByText('Gemini started in Main, in a terminal').waitFor()
  await button.click()
  await page.getByLabel('Open as').selectOption('terminal')
  await page.getByRole('button', { name: 'Start agent' }).click()
  await page.getByText('Gemini started in Main', { exact: true }).waitFor()
  await button.click()
  assert.equal(await page.getByLabel('Open as').inputValue(), 'terminal')
})

test('keeps the message when the agent does not start', async (t) => {
  const page = await open(t, { refuse: true, theme: 'light' })
  await page.getByRole('button', { name: 'Book train tickets', exact: true }).click()
  await page.getByRole('button', { name: 'Send to agent' }).click()
  await page.getByRole('button', { name: 'Start agent' }).click()
  await page.locator('#send').getByText('monday said: no').waitFor()
  assert.match(await page.getByLabel('Message to the agent').inputValue(), /Book train tickets/)
  await page.screenshot({ path: `${shots}/send-refused-light.png` })
})

test('cards open and close, one at a time', async (t) => {
  const page = await open(t)
  const title = (name) => page.getByRole('button', { name, exact: true })
  await title('Review the print proofs').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Send to agent' }).count(), 0)
  await title('Review the print proofs').click()
  assert.deepEqual(await page.locator('.details dt').allTextContents(), ['Board', 'Group', 'Status', 'Priority', 'Due', 'Owner'])
  await page.screenshot({ path: `${shots}/open-dark.png` })
  await page.getByLabel('Status of Review the print proofs').selectOption({ label: 'Not Started' })
  await page.getByText('Not Started: Review the print proofs').waitFor()
  assert.equal(await page.locator('.details').count(), 1, 'changing the status keeps the card open')
  await page.getByRole('button', { name: 'Refresh' }).click()
  assert.equal(await page.locator('.details').count(), 1, 'a refresh keeps the card open')
  await page.locator('[data-task="4"] .date').click()
  assert.equal(await page.locator('.details').count(), 1)
  assert.equal(await title('Review the print proofs').getAttribute('aria-expanded'), 'false')
  await page.keyboard.press('Tab')
  await title('Set the budgets for next season, including the smaller markets').press('Enter')
  assert.equal(await page.locator('.details').count(), 0)
})

test('the calendar shows the chosen day, and Today comes back', async (t) => {
  const page = await open(t)
  await page.getByLabel('Arrange tasks').selectOption('calendar')
  const headings = () => page.locator('.heading strong').allTextContents()
  const titles = (name) => page.locator('section').filter({ hasText: name }).locator('.title').allTextContents()
  await page.getByText('December 2026').waitFor()
  assert.deepEqual(await headings(), ['Today · Mon 28 Dec', 'Overdue', 'Planned for this week'])
  assert.deepEqual(await titles('Today · Mon 28 Dec'), ['Review the print proofs', 'Book train tickets'])
  await page.screenshot({ path: `${shots}/calendar-dark.png` })

  const back = page.getByRole('button', { name: 'Back to calendar' })
  await page.getByRole('button', { name: /^Mon 21 Dec, 1 task$/ }).click()
  await back.click()
  assert.deepEqual(await headings(), ['Mon 21 Dec'])
  assert.deepEqual(await titles('Mon 21 Dec'), ['Write the January launch plan'])

  await page.getByRole('button', { name: 'Next month' }).click()
  await page.getByText('January 2027').waitFor()
  assert.deepEqual(await headings(), ['Mon 21 Dec'], 'turning the page keeps the chosen day')
  await page.getByRole('button', { name: /^Wed 6 Jan/ }).click()
  await page.getByText('Nothing due this day.').waitFor()
  await back.click()
  await page.keyboard.press('ArrowLeft')
  assert.deepEqual(await titles('Tue 5 Jan'), ['Send the final artwork'])
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Tue 5 Jan/)

  await page.getByRole('button', { name: 'Go to today' }).click()
  await page.getByText('December 2026').waitFor()
  assert.equal((await headings())[0], 'Today · Mon 28 Dec')
  await page.getByRole('button', { name: 'Mark done: Book train tickets' }).click()
  await page.clock.runFor(400)
  await page.getByRole('button', { name: /^Mon 28 Dec, today, 1 task$/ }).waitFor()
})

test('clicking a day shows only its tasks, until going back', async (t) => {
  const page = await open(t)
  await page.getByLabel('Arrange tasks').selectOption('calendar')
  const grid = page.getByRole('group', { name: 'Calendar' })
  const titles = () => page.locator('#list .title').allTextContents()
  // Folded under the calendar, the day still opens in full.
  await page.getByRole('button', { name: /^Today · Mon 28 Dec/ }).click()
  await page.getByRole('button', { name: /^Mon 28 Dec, today/ }).click()
  assert.equal(await grid.count(), 0)
  assert.equal(await page.locator('.rise').count(), 1)
  assert.deepEqual(await titles(), ['Review the print proofs', 'Book train tickets'], 'no overdue or weekly tasks')
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${shots}/day-dark.png` })
  await page.getByRole('button', { name: 'Refresh' }).click()
  assert.equal(await grid.count(), 0, 'a refresh stays on the day')
  assert.equal(await page.locator('.rise').count(), 0, 'and does not slide again')
  await page.getByRole('button', { name: 'Book train tickets', exact: true }).click()
  await page.getByRole('button', { name: 'Send to agent' }).waitFor()
  await page.getByRole('button', { name: 'Mark done: Book train tickets' }).click()
  await page.clock.runFor(400)
  await page.getByText('Done: Book train tickets').waitFor()
  assert.deepEqual(await titles(), ['Review the print proofs'])
  await page.getByRole('button', { name: 'Back to calendar' }).click()
  await grid.waitFor()
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Mon 28 Dec, today/)
  await page.getByRole('button', { name: /^Mon 21 Dec/ }).click()
  await page.getByLabel('Arrange tasks').selectOption('date')
  await page.getByLabel('Arrange tasks').selectOption('calendar')
  await grid.waitFor()
})

test('the calendar in a light theme and a narrow sidebar', async (t) => {
  const page = await open(t, { theme: 'light' })
  await page.setViewportSize({ width: 260, height: 760 })
  await page.getByLabel('Arrange tasks').selectOption('calendar')
  await page.getByText('December 2026').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is cut off')
  await page.screenshot({ path: `${shots}/calendar-light.png` })
})
