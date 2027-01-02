// Standalone demonstration. Only local checklist entries and human sign-offs are allowed.
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const local = { id: 'local', title: 'Local', description: 'Record the checklist on this machine.' }
export const runnerEnv = []
export const project = {
  id: 'checklist', title: 'Checklist', notice: 'Inspections stay on this machine.',
  roles: [{
    id: 'inspect', agent: 'ListInspector', title: 'Checklist', dispatch: 'source', sources: [local],
    description: 'Record a list of items and request a sign-off.',
    schedule: { enabled: false, days: [1, 2, 3, 4, 5], time: '09:00', timezone: 'UTC', source: 'local' },
  }],
}
const catalog = [
  { action: 'item', title: 'Checklist item', description: 'Add an item to the record.', icon: 'list',
    agent: 'inspector', kinds: ['inspect'], ports: ['next'], hint: '{text}',
    fields: [{ key: 'text', label: 'Item', type: 'text', default: 'Check the room', min: 1, max: 200 }] },
  { action: 'signoff', title: 'Sign off', description: 'Wait for confirmation.', icon: 'user',
    agent: 'human', kinds: ['inspect'], ports: ['next'], approval: true, hint: '{guidance}',
    fields: [{ key: 'guidance', label: 'Confirmation', type: 'text', default: 'Confirm the list is complete.', min: 1, max: 200 }] },
]

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
const id = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value)
const token = value => typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value)
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const now = () => new Date().toISOString()
function keys(obj, allowed) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => allowed.includes(k)), 'Unexpected fields')
}

export function validateDispatch(kind, input) {
  keys(input, ['workflow', 'source', 'trigger', 'requestId', 'revision'])
  check(kind === 'inspect' && id(input.workflow) && input.source === 'local' &&
    (input.trigger === undefined || ['manual', 'schedule'].includes(input.trigger)) &&
    token(input.requestId) && token(input.revision), 'Choose a local checklist')
}

function validateSchedule(s) {
  keys(s, ['enabled', 'source', 'time', 'timezone', 'days'])
  check(typeof s.enabled === 'boolean' && s.source === 'local' && typeof s.time === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) && typeof s.timezone === 'string', 'Invalid local schedule')
  check(Array.isArray(s.days) && s.days.length && new Set(s.days).size === s.days.length &&
    s.days.every(n => Number.isInteger(n) && n >= 0 && n <= 6), 'Choose distinct weekdays')
  try { new Intl.DateTimeFormat('en', { timeZone: s.timezone }) }
  catch { check(false, 'Unknown timezone') }
}

// This project supports one connected list per workflow. Only the links decide the order.
function ordered(flow) {
  check(Array.isArray(flow.nodes) && flow.nodes.length && Array.isArray(flow.edges), 'Add a checklist item')
  const nodes = new Map(), next = new Map()
  for (const n of flow.nodes) {
    keys(n, ['id', 'action', 'title', 'approval', 'config', 'position'])
    const spec = catalog.find(a => a.action === n.action)
    check(id(n.id) && !nodes.has(n.id) && text(n.title, 72) && spec, 'Invalid checklist step')
    check(typeof n.approval === 'boolean' && (!spec.approval || n.approval), 'Sign-offs require approval')
    const { key, max } = spec.fields[0]
    keys(n.config, [key])
    check(text(n.config[key], max), 'Enter ' + key + ' for ' + n.id)
    if (n.position !== undefined) {
      keys(n.position, ['x', 'y'])
      check([n.position.x, n.position.y].every(v => Number.isFinite(v) && Math.abs(v) <= 1_000_000), 'Invalid position')
    }
    nodes.set(n.id, n)
  }
  for (const edge of flow.edges) {
    keys(edge, ['from', 'to', 'port'])
    check(edge.port === 'next' && nodes.has(edge.from) && nodes.has(edge.to) && !next.has(edge.from),
      'Use one next connection per item')
    next.set(edge.from, edge.to)
  }
  const path = []
  for (let cursor = flow.entry; cursor !== undefined; cursor = next.get(cursor)) {
    check(nodes.has(cursor), 'Choose a start and remove cycles')
    path.push(nodes.get(cursor))
    nodes.delete(cursor)
  }
  check(!nodes.size, 'Connect every checklist item')
  return path
}

function validateDefinition(d) {
  keys(d, ['schemaVersion', 'project', 'workflows'])
  check(d.schemaVersion === 2 && d.project === project.title && Array.isArray(d.workflows) && d.workflows.length,
    'Define a checklist workflow')
  const used = new Set()
  for (const flow of d.workflows) {
    keys(flow, ['id', 'kind', 'title', 'entry', 'nodes', 'edges', 'schedule'])
    check(flow.kind === 'inspect' && id(flow.id) && !used.has(flow.id) && text(flow.title, 72), 'Invalid workflow')
    used.add(flow.id)
    validateSchedule(flow.schedule)
    ordered(flow)
  }
  check(Buffer.byteLength(JSON.stringify(d)) <= 1024 * 1024, 'Checklist exceeds 1 MiB')
}

function advance(run, action) {
  for (const step of run.steps) {
    if (step.status === 'completed') continue
    run.stage = step.id
    if (action === 'cancel') {
      step.status = run.status = 'cancelled'
      run.history.push({ at: now(), stage: step.id, message: 'Cancelled' })
      return
    }
    if (step.approval && step.status !== 'waiting') {
      step.status = run.status = 'waiting'
      run.history.push({ at: now(), stage: step.id, message: 'Awaiting approval' })
      return
    }
    const summary = step.action === 'item' ? step.config.text : 'Confirmed · ' + step.config.guidance
    step.status = 'completed'
    step.output = { summary }
    run.history.push({ at: now(), stage: step.id, message: summary })
  }
  run.status = 'completed'
}

export function createFactory({
  stateDir = fileURLToPath(new URL('./.state', import.meta.url)),
  definitionPath = fileURLToPath(new URL('./workflows.json', import.meta.url)),
} = {}) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(stateDir, 'lists.sqlite'), { timeout: 5000 })
  db.exec('CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, payload TEXT);' +
    'CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, run TEXT, signature TEXT)')
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function getState() {
    const definition = JSON.parse(readFileSync(definitionPath, 'utf8'))
    validateDefinition(definition)
    const runs = db.prepare('SELECT payload FROM runs ORDER BY rowid DESC').all().map(row => JSON.parse(row.payload))
    return { definition, revision: digest(definition), catalog, runs }
  }
  function saveDefinition({ definition, revision }) {
    validateDefinition(definition)
    return atomic(() => {
      check(getState().revision === revision, 'Definition changed. Reload before saving.', 409)
      const temp = definitionPath + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(temp, JSON.stringify(definition, null, 2) + '\n', { flag: 'wx', flush: true })
        renameSync(temp, definitionPath)
      } finally { rmSync(temp, { force: true }) }
      return getState()
    })
  }
  function invoke(action, input) {
    const { definition, revision, runs } = getState()
    const { requestId } = input
    const signature = digest([action, Object.entries(input).sort(([a], [b]) => a.localeCompare(b))])
    const prior = db.prepare('SELECT run,signature FROM requests WHERE id=?').get(requestId)
    if (prior) {
      check(prior.signature === signature, 'Request ID already used', 409)
      return runs.find(r => r.id === prior.run)
    }
    let run
    if (action === 'dispatch') {
      check(input.revision === revision, 'Definition changed', 409)
      const flow = definition.workflows.find(w => w.id === input.workflow)
      check(flow, 'Unknown checklist', 404)
      validateDispatch(flow.kind, input)
      check(input.trigger !== 'schedule' || flow.schedule.enabled, 'Schedule disabled', 409)
      check(!runs.some(r => r.workflow === flow.id && r.status === 'waiting'), 'Finish the pending inspection first', 409)
      const steps = ordered(flow).map(n => ({ ...n, status: 'queued',
        agent: catalog.find(a => a.action === n.action).agent }))
      run = { id: randomUUID(), title: flow.title, workflow: flow.id, kind: flow.kind, requestId, revision,
        source: input.source, trigger: input.trigger ?? 'manual', startedAt: now(), steps, history: [], requestIds: [] }
    } else {
      keys(input, ['id', 'requestId', 'version'])
      run = runs.find(r => r.id === input.id)
      check(run, 'Unknown run', 404)
      check(action !== 'resume' && run.status === 'waiting' && run.version === input.version, 'No matching pending sign-off', 409)
    }
    advance(run, action)
    run.version = randomUUID()
    run.requestIds.push(requestId)
    db.prepare('INSERT INTO runs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
      .run(run.id, JSON.stringify(run))
    db.prepare('INSERT INTO requests VALUES(?,?,?)').run(requestId, run.id, signature)
    return run
  }
  const command = action => async input => {
    check(token(input?.requestId), 'A request ID is required')
    return atomic(() => invoke(action, input))
  }
  return { getState, validateDefinition, saveDefinition, close: () => db.close(),
    dispatch: command('dispatch'), approve: command('approve'), cancel: command('cancel'), resume: command('resume') }
}

export function present(snapshot) {
  return {
    ...snapshot, project, connections: [], reports: [],
    dispatch: snapshot.definition.workflows.map(w => ({ workflow: w.id, sources: [{ ...local, submit: 'Start run' }] })),
    runs: snapshot.runs.map(run => ({
      ...run, sourceTitle: local.title, panels: [],
      steps: run.steps.map(step => ({ ...step, panels: [], approvalHint: step.config.guidance ?? step.config.text })),
    })),
  }
}
