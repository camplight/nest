// Real local Nest UI, two API processes, a runner and the repository-independent example.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'

const root = dirname(import.meta.dirname)
const dir = mkdtempSync(join(tmpdir(), 'nest-native-smoke-'))
const port = '4932'
const base = 'http://127.0.0.1:' + port + '/'
let server, browser
try {
  for (const path of [
    'server',
    'scripts/setup.mjs',
    'package.json',
    'media.ts',
    'schedules.ts',
    'examples/checklist/.factory/project.mjs',
    'examples/checklist/.factory/workflows.json',
  ]) {
    cpSync(join(root, path), join(dir, path), { recursive: true })
  }
  for (const path of ['node_modules', 'dist']) symlinkSync(realpathSync(join(root, path)), join(dir, path), 'dir')
  server = spawn(
    process.execPath,
    ['--import', 'tsx', 'server/start.ts', '--canvas', '--repo', 'examples/checklist', '--port', port],
    {
      cwd: dir,
      env: { HOME: dir, PATH: process.env.PATH, USER: process.env.USER },
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  )
  // Never connect to a different process that happens to own the test port.
  const [first] = await Promise.race([
    once(server.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
    once(server, 'exit').then(() => {
      throw Error('Canvas smoke launcher exited before readiness.')
    }),
  ])
  assert.ok(String(first).includes('Nest factory ready at ' + base))
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--renderer-process-limit=1'],
  })
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  const errors = [],
    sockets = new Set()
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', ws => ws.on('framereceived', () => sockets.add(new URL(ws.url()).pathname)))
  await page.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()))
  page.setDefaultTimeout(12000)
  await page.goto(base)
  const params = new URL(page.url()).searchParams
  assert.equal(params.get('view'), 'canvas')
  const id = params.get('canvas')
  const board = await (await fetch(base + 'api/canvases/' + id + '/board')).json()
  assert.equal(board.cards.length, 2)
  assert.equal(board.links.length, 1)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const panel = page.frameLocator('dialog iframe')
  await click('Run workflow')
  await panel.getByRole('button', { name: 'Start run' }).click()
  await panel.getByRole('button', { name: 'Approve and continue' }).waitFor()
  await click('Close panel')
  await click('Review runs')
  await panel.getByRole('button', { name: 'Approve and continue' }).click()
  await panel.locator('.run-details').getByText('Completed', { exact: true }).waitFor()
  await click('Close panel')
  await page.waitForFunction(
    async to => {
      const events = await (await fetch('/api/events?type=message.created&channelId=' + to)).json()
      return events.some(e => e.source === 'agent:Switchyard' && e.payload?.nestSwitchyard?.kind === 'handoff')
    },
    board.links[0].to,
    { timeout: 24000, polling: 500 }
  )
  assert.deepEqual(sockets, new Set(['/ws', '/ws/canvases/' + id]))
  assert.deepEqual(await page.context().cookies(), [])
  assert.deepEqual(errors, [])
  console.log('Native Canvas smoke passed · Checklist dispatch, review, live sockets and Switchyard handoff')
} finally {
  await browser?.close()
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit')
    server.kill('SIGTERM')
    await exited
  }
  rmSync(dir, { recursive: true, force: true })
}
