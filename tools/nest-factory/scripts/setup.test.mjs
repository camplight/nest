import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, readlinkSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { linkNest } from './setup.mjs'

const installed = dirname(realpathSync(join(import.meta.dirname, '..', 'node_modules')))
function fresh(t) {
  const temp = mkdtempSync(join(tmpdir(), 'companion-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'companion')
  mkdirSync(root)
  return { root, sibling: join(temp, 'nest'), modules: join(root, 'node_modules') }
}

test('linking reuses an installed Nest and prefers the existing selection on subsequent calls', t => {
  const { root, sibling, modules } = fresh(t)
  mkdirSync(sibling)
  assert.equal(linkNest(root, installed), installed)
  const target = readlinkSync(modules)
  assert.equal(linkNest(root), installed)
  assert.equal(linkNest(root, installed), installed)
  assert.throws(() => linkNest(root, sibling), /different checkout/)
  assert.equal(readlinkSync(modules), target)
})

test('setup defaults to the sibling only on first run', t => {
  const { root, sibling, modules } = fresh(t)
  symlinkSync(installed, sibling, 'dir')
  assert.throws(() => linkNest(root, undefined, { requireExisting: true }), /setup/)
  assert.equal(existsSync(modules), false)
  assert.equal(linkNest(root), installed)
  assert.equal(linkNest(root, installed, { requireExisting: true }), installed)
  assert.equal(realpathSync(modules), join(installed, 'node_modules'))
})

test('invalid roots, regular directories and broken links are never overwritten', t => {
  const { root, sibling, modules } = fresh(t)
  mkdirSync(sibling)
  assert.throws(() => linkNest(root, sibling), /Nest/)
  assert.equal(existsSync(modules), false)
  mkdirSync(modules)
  assert.throws(() => linkNest(root, installed), /node_modules/)
  const broken = fresh(t)
  symlinkSync(broken.sibling, broken.modules, 'dir')
  assert.throws(() => linkNest(broken.root, installed), /node_modules/)
  assert.equal(readlinkSync(broken.modules), broken.sibling)
})
