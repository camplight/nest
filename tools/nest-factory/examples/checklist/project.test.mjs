import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFactory, present, runnerEnv, validateDispatch } from './.factory/project.mjs'

function open(t) {
  const stateDir = mkdtempSync(join(tmpdir(), 'demo-list-'))
  const definitionPath = join(stateDir, 'workflows.json')
  copyFileSync(new URL('./.factory/workflows.json', import.meta.url), definitionPath)
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const connect = () => {
    const f = createFactory({ stateDir, definitionPath })
    t.after(f.close)
    return f
  }
  return { ...connect(), connect }
}

test('edit and run a new inspection, then sign off from a second process after workflow edits', async t => {
  const f = open(t)
  const state = present(f.getState())
  assert.equal(state.project.roles[0].id, 'inspect')
  assert.deepEqual(runnerEnv, [])
  assert.deepEqual(state.reports, [])
  assert.equal(state.dispatch[0].sources[0].id, 'local')
  const copy = structuredClone(state.definition.workflows[0])
  copy.id = 'doors'
  copy.nodes[0].config.text = 'Confirm all doors are locked'
  copy.nodes.reverse()
  state.definition.workflows.push(copy)
  const saved = f.saveDefinition(state)
  assert.throws(() => f.saveDefinition(state), { status: 409 })
  const dispatch = { workflow: 'doors', source: 'local', requestId: 'inspect-1', revision: saved.revision }
  const pending = await f.dispatch(dispatch)
  assert.equal(pending.steps[0].output.summary, 'Confirm all doors are locked')
  assert.equal(pending.status, 'waiting')
  assert.equal(pending.steps[1].action, 'signoff')
  const other = f.connect()
  assert.equal((await other.dispatch(dispatch)).id, pending.id)
  assert.equal(present(other.getState()).runs[0].steps[1].approvalHint, 'Confirm the list is complete.')
  saved.definition.workflows.pop()
  other.saveDefinition(saved)
  await assert.rejects(f.approve({ id: pending.id, version: 'wrong', requestId: 's1' }), { status: 409 })
  const approval = { id: pending.id, version: pending.version, requestId: 's2' }
  const result = await other.approve(approval)
  assert.equal(result.status, 'completed')
  assert.equal((await f.approve(approval)).version, result.version)
  await assert.rejects(f.cancel(approval), { status: 409 })
  await assert.rejects(f.dispatch({ ...dispatch, requestId: 'inspect-2' }), { status: 409 })
})

test('rejects invalid graphs, external actions, unapproved schedules and invalid sources', async t => {
  const f = open(t)
  const state = f.getState()
  for (const change of [
    w => { w.nodes[0].action = 'shell' }, w => { w.nodes[1].approval = false },
    w => { w.nodes[0].config.command = 'foo' }, w => { w.edges[0].to = w.entry },
    w => { w.nodes[1].id = w.nodes[0].id }, w => { w.schedule.source = 'other' },
    w => { w.schedule.timezone = 'Not/Valid' }, w => { w.edges.length = 0 },
  ]) {
    const definition = structuredClone(state.definition)
    change(definition.workflows[0])
    assert.throws(() => f.validateDefinition(definition), { status: 400 })
  }
  const request = { workflow: 'room', source: 'local', revision: state.revision, requestId: 'schedule:1', trigger: 'schedule' }
  validateDispatch('inspect', request)
  assert.throws(() => validateDispatch('inspect', { ...request, source: 'other' }), { status: 400 })
  assert.throws(() => validateDispatch('inspect', { ...request, url: 'https://example.com' }), { status: 400 })
  await assert.rejects(f.dispatch(request), { status: 409 })
  state.definition.workflows[0].schedule.enabled = true
  const { revision } = f.saveDefinition(state)
  const pending = await f.dispatch({ ...request, revision })
  await assert.rejects(f.dispatch({ ...request, revision, requestId: 'schedule:2' }), { status: 409 })
  const cancelled = await f.cancel({ id: pending.id, version: pending.version, requestId: 'cancel-1' })
  assert.equal(cancelled.status, 'cancelled')
})
