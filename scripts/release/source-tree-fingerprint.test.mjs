import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('source:fingerprint emits a SHA-256 fingerprint for the Node checkout', () => {
  const script = fileURLToPath(new URL('../source-tree-fingerprint.mjs', import.meta.url))
  const output = execFileSync(process.execPath, [script], { encoding: 'utf8' })
  const { algorithm, fileCount, digest } = JSON.parse(output)

  assert.equal(algorithm, 'sha256')
  assert.ok(Number.isInteger(fileCount) && fileCount > 0)
  assert.match(digest, /^[0-9a-f]{64}$/u)
})
