import { assert, test } from 'orca/testing'
import { HOME, NOTES, STATUS, TEAM } from './fixtures'
import { shape } from './monday'
import { guess, readSetup, refit } from './setup'

test('guesses each column, and uses label ids rather than their place', () => {
  assert.deepEqual(guess(shape(TEAM)), {
    id: '200', name: 'Team plan', status: 'state', done: [1], hold: [3], start: 17,
    due: { id: 'due', type: 'date' }, owner: 'who', priority: 'prio', week: 'week', doneGroups: []
  })
  assert.deepEqual(guess(shape(HOME)), {
    id: '100', name: 'Home', status: 's', done: [1], hold: [3], start: 17,
    due: { id: 't', type: 'timeline' }, owner: null, priority: null, week: null, doneGroups: ['gd']
  })
  assert.equal(guess(shape(NOTES)), null)
})

test('offers labels in board order, without retired ones', () => {
  const labels = shape(TEAM).columns.find((each) => each.id === 'state')!.labels
  assert.deepEqual(labels.map((each) => each.label), ['Not Started', 'In Progress', 'Shipped', 'On Hold'])
})

test('falls back to label names when monday flags none as done', () => {
  const labels = STATUS.labels.map((each) => ({ ...each, is_done: false, label: each.label === 'Shipped' ? 'Completed' : each.label }))
  const plain = { ...HOME, columns: [{ ...HOME.columns[0]!, settings: { labels } }] }
  assert.deepEqual(guess(shape(plain))!.done, [1])
})

test('keeps earlier choices that still exist', () => {
  const old = { ...guess(shape(TEAM))!, done: [0, 9], priority: 'gone', start: null }
  assert.deepEqual(refit(shape(TEAM), old), { ...old, done: [0], priority: null })
  assert.deepEqual(refit(shape(TEAM), { ...old, status: 'gone' }), guess(shape(TEAM)))
})

test('refuses a setup that is not one', () => {
  const good = { boards: [guess(shape(TEAM))!], weekStart: 1 }
  assert.deepEqual(readSetup({ ...good, extra: 1 }), good)
  const bad = (change: object) => readSetup({ ...good, boards: [{ ...good.boards[0], ...change }] })
  assert.equal(bad({ done: [] }), null)
  assert.equal(bad({ status: 'a") { x' }), null)
  assert.equal(bad({ id: '1]' }), null)
  assert.equal(bad({ due: { id: 'due', type: 'text' } }), null)
  assert.equal(readSetup({ ...good, boards: [good.boards[0], good.boards[0]] }), null)
  assert.equal(readSetup({ ...good, weekStart: 3 }), null)
  assert.equal(readSetup(null), null)
})
