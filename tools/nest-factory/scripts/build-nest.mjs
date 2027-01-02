import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { linkNest } from './setup.mjs'

const root = dirname(import.meta.dirname)
const nest = linkNest(root, process.env.NEST_ROOT, { requireExisting: true })
const ui = join(nest, 'apps/user-ui')
// Use the UI workspace's Vite and plugins. The repo root may use a different major.
const fromUI = createRequire(join(ui, 'package.json'))
const { build } = await import(pathToFileURL(fromUI.resolve('vite')))
// Ignore hosted settings and workspace dotenv files in this single-origin local build.
for (const name of Object.keys(process.env)) if (name.startsWith('VITE_')) delete process.env[name]
process.env.VITE_CANVAS_TOOL_PATH = '/demo/software-factory'
process.chdir(ui)
await build({
  root: ui,
  configLoader: 'runner',
  envDir: false,
  build: { outDir: join(root, 'dist/nest'), emptyOutDir: true },
})
