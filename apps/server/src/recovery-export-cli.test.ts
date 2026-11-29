import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { build } from 'esbuild'
import { expect, it } from 'vitest'

const run = promisify(execFile)

it.skipIf(process.platform !== 'linux')(
  'exports exact raw recovery bytes across the copy boundary without altering the source',
  async () => {
    const server = await realpath(fileURLToPath(new URL('..', import.meta.url)))
    const root = await mkdtemp(join(server, 'recovery-export-test-'))
    try {
      const cli = join(root, 'recovery-export.mjs')
      const { outputFiles } = await build({
        entryPoints: [fileURLToPath(new URL('./recovery-export-cli.ts', import.meta.url))],
        bundle: true,
        platform: 'node',
        format: 'esm',
        external: ['koffi', 'better-sqlite3'],
        write: false
      })
      await writeFile(cli, outputFiles[0]!.contents, { mode: 0o600 })

      const files = {
        'state.sqlite3': randomBytes(1024 * 1024 + 19),
        'state.sqlite3-wal': Buffer.from('raw WAL fixture'),
        'state.sqlite3-shm': Buffer.alloc(0)
      }
      for (const [name, bytes] of Object.entries(files)) {
        await writeFile(join(root, name), bytes, { mode: 0o600 })
      }

      const archive = join(root, 'recovery.tar')
      const { stdout } = await run(
        process.execPath,
        [cli, '--raw', join(root, 'state.sqlite3'), archive],
        { timeout: 10_000 }
      )
      expect(JSON.parse(stdout)).toEqual({ path: archive, bytes: (await stat(archive)).size })

      const extracted = join(root, 'extracted')
      await mkdir(extracted, { mode: 0o700 })
      await run('/usr/bin/tar', ['-xf', archive, '-C', extracted], { timeout: 10_000 })
      for (const [name, bytes] of Object.entries(files)) {
        expect((await readFile(join(extracted, name))).equals(bytes), `archived ${name}`).toBe(true)
        expect((await readFile(join(root, name))).equals(bytes), `source ${name}`).toBe(true)
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000
)
