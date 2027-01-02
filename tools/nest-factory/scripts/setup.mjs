import { existsSync, lstatSync, realpathSync, symlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const files = [
  'apps/api/src/server.ts', 'apps/api/src/demos.ts', 'scripts/start-orgops.ts',
  'apps/user-ui/src/PublishedArtifacts.tsx', 'apps/user-ui/public/brand/nest-mark.svg',
  'apps/user-ui/public/design/nest-wordmark.svg',
  'vendor/orgops/apps/api/src/app.ts', 'vendor/orgops/apps/agent-runner/src/runner.ts',
  'node_modules/.bin/tsc', 'node_modules/.bin/tsx', 'node_modules/.bin/vite', 'node_modules/.bin/vitest',
]
const workspaces = {
  '@nest/api': 'apps/api', '@nest/orgops-client': 'packages/orgops-client', '@nest/schemas': 'packages/schemas',
  '@orgops/api': 'vendor/orgops/apps/api', '@orgops/agent-runner': 'vendor/orgops/apps/agent-runner',
}

export function linkNest(root, requested, { requireExisting = false } = {}) {
  const local = join(root, 'node_modules')
  const existing = lstatSync(local, { throwIfNoEntry: false })
  if (!existing && requireExisting) throw Error('Run npm run setup before starting the companion.')
  if (existing && (!existing.isSymbolicLink() || !existsSync(local))) {
    throw Error('Existing node_modules is a directory, file or broken link. Inspect it before continuing.')
  }
  const linked = existing && realpathSync(local)
  const candidate = requested || (linked ? dirname(linked) : resolve(root, '../nest'))
  if (!existsSync(candidate)) throw Error('Set NEST_ROOT to an installed Nest checkout.')
  const nest = realpathSync(candidate)
  const modules = join(nest, 'node_modules')
  if (linked && linked !== modules) {
    throw Error('node_modules already points to a different checkout. No changes made.')
  }
  for (const file of files) {
    if (!existsSync(join(nest, file))) throw Error('Nest is missing ' + file + '. Check its submodule and dependencies.')
  }
  for (const [name, path] of Object.entries(workspaces)) {
    const pkg = join(modules, name)
    if (!existsSync(pkg) || realpathSync(pkg) !== realpathSync(join(nest, path))) {
      throw Error('Install workspace dependencies in Nest. Expected ' + name + ' from ' + nest + '.')
    }
  }
  if (realpathSync(modules) !== modules) throw Error('Use an installed Nest checkout with its own node_modules.')
  if (!existing) symlinkSync(modules, local, 'dir')
  return nest
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  try {
    if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Use Node 24 or newer.')
    const selected = linkNest(dirname(import.meta.dirname), process.env.NEST_ROOT)
    console.log('Using Nest from ' + selected)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
