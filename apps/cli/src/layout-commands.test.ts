import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

import type { AgentWorkspaceClient } from '@agent-workspace/client-runtime'
import type { GroupDeleteRequest } from '@agent-workspace/contracts'
import { layoutRequest, parseLayoutCommand, runLayoutCommand } from './layout-commands'
import { parseOrganizationCommand, runOrganizationCommand } from './organization-commands'

const epoch = randomUUID()
const layoutId = randomUUID()
const first = randomUUID()
const second = randomUUID()
const key = randomUUID()

function groupDeleteRequest(...options: string[]) {
  const command = parseOrganizationCommand(
    ['group', 'delete', '--group-id', first, ...options],
    '/private/session'
  )
  assert.ok(command)
  const client = {
    deleteGroup: (request: GroupDeleteRequest) => Promise.resolve(request)
  } as unknown as AgentWorkspaceClient
  return runOrganizationCommand(client, command, epoch) as Promise<GroupDeleteRequest>
}

await test('layout and organization revisions preserve integer boundaries and exact errors', async () => {
  for (const request of [
    (value: string) =>
      layoutRequest(
        parse(['layout', 'delete', '--layout-id', layoutId, '--expected-revision', value]),
        epoch
      ),
    (value: string) => groupDeleteRequest('--expected-revision', value)
  ]) {
    for (const value of ['0', '1', '9007199254740991']) {
      assert.equal((await request(value)).expectedRevision, Number(value))
    }
    for (const value of [
      '-1',
      '01',
      '+1',
      '1.0',
      '1e3',
      ' 1',
      '1 ',
      'NaN',
      'Infinity',
      '9007199254740992'
    ]) {
      await assert.rejects(async () => request(value), {
        name: 'Error',
        message: '--expected-revision must be a nonnegative safe integer'
      })
    }
  }
})

function parse(args: string[]) {
  const parsed = parseLayoutCommand(args, '/private/session')
  assert.ok(parsed)
  return parsed
}

await test('layout and group deletes preserve explicit keys and generate fresh missing keys', async () => {
  const generatedKeys = new Set<string>()
  for (const request of [
    (...options: string[]) =>
      layoutRequest(
        parse([
          'layout',
          'delete',
          '--layout-id',
          layoutId,
          '--expected-revision',
          '4',
          ...options
        ]),
        epoch
      ),
    (...options: string[]) => groupDeleteRequest('--expected-revision', '4', ...options)
  ]) {
    assert.equal((await request('--idempotency-key', key)).idempotencyKey, key)
    for (const result of [await request(), await request()]) {
      assert.equal(result.expectedRevision, 4)
      assert.equal(result.idempotencyEpoch, epoch)
      assert.match(
        result.idempotencyKey,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
      )
      generatedKeys.add(result.idempotencyKey)
    }
  }
  assert.equal(generatedKeys.size, 4)
})

await test('layout save and select-many preserve workspace ID errors and their order', () => {
  const cases: [string[], string][] = [
    [['--workspace-id'], '--workspace-id requires a value'],
    [['--workspace-id', ''], '--workspace-id requires a value'],
    [['--workspace-id', '--expected-revision', '1'], '--workspace-id requires a value'],
    [['--unknown', '--workspace-id'], '--workspace-id requires a value'],
    [['--unknown'], 'Unknown or repeated option: --unknown'],
    [
      ['--expected-revision', '1', '--expected-revision', '2'],
      'Unknown or repeated option: --expected-revision'
    ],
    [[], '--workspace-id is required']
  ]
  for (const [args, message] of cases) {
    const error = { name: 'Error', message }
    assert.throws(() => parseLayoutCommand(['layout', 'save', ...args], '/private/session'), error)
    assert.throws(
      () => parseOrganizationCommand(['workspace', 'select-many', ...args], '/private/session'),
      error
    )
  }
})

await test('save preserves workspace order and exact idempotency identity', async () => {
  const command = parse([
    'layout',
    'save',
    '--layout-id',
    layoutId,
    '--name',
    'Review',
    '--workspace-id',
    second,
    '--workspace-id',
    first,
    '--expected-revision',
    '12',
    '--idempotency-key',
    key
  ])
  const expected = {
    layoutId,
    name: 'Review',
    workspaceIds: [second, first],
    expectedRevision: 12,
    idempotencyEpoch: epoch,
    idempotencyKey: key
  }
  assert.deepEqual(await layoutRequest(command, epoch), expected)
  const seen: unknown[] = []
  const client = {
    saveLayout: (request: unknown) => {
      seen.push(request)
      return Promise.resolve({ revision: 13 })
    }
  } as unknown as AgentWorkspaceClient
  assert.deepEqual(await runLayoutCommand(client, command, epoch), { revision: 13 })
  assert.deepEqual(seen, [expected])
})

await test('delete and apply dispatch to their matching Node methods', async () => {
  for (const [verb, method] of [
    ['delete', 'deleteLayout'],
    ['apply', 'applyLayout']
  ] as const) {
    const command = parse([
      'layout',
      verb,
      '--layout-id',
      layoutId,
      '--expected-revision',
      '4',
      '--idempotency-key',
      key
    ])
    const seen: unknown[] = []
    const client = {
      [method]: (request: unknown) => {
        seen.push(request)
        return Promise.resolve({ revision: 5 })
      }
    } as unknown as AgentWorkspaceClient
    assert.deepEqual(await runLayoutCommand(client, command, epoch), { revision: 5 })
    assert.deepEqual(seen, [
      { layoutId, expectedRevision: 4, idempotencyEpoch: epoch, idempotencyKey: key }
    ])
  }
})

await test('import reads one validated portable envelope before dispatch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-workspace-layout-cli-'))
  const path = join(root, 'layout.json')
  const paneId = randomUUID()
  const tabId = randomUUID()
  const envelope = {
    formatVersion: 1,
    name: 'Portable',
    template: {
      workspaces: [
        {
          id: first,
          name: 'Workspace',
          description: null,
          color: null,
          workingDirectory: '/tmp',
          layout: { kind: 'leaf', paneId },
          selectedPaneId: paneId,
          panes: { [paneId]: { id: paneId, tabs: [tabId], selectedTabId: tabId, title: null } },
          tabs: {
            [tabId]: {
              id: tabId,
              paneId,
              title: 'Shell',
              customTitle: null,
              content: { kind: 'terminal', launch: { cwd: '/tmp', rows: 24, cols: 80 } },
              createdAt: 1
            }
          },
          createdAt: 1,
          updatedAt: 1
        }
      ]
    }
  }
  try {
    await writeFile(path, JSON.stringify(envelope))
    const command = parse([
      'layout',
      'import',
      '--layout-id',
      layoutId,
      '--file',
      path,
      '--expected-revision',
      '9',
      '--idempotency-key',
      key
    ])
    const seen: unknown[] = []
    const client = {
      importLayout: (request: unknown) => {
        seen.push(request)
        return Promise.resolve({ revision: 10 })
      }
    } as unknown as AgentWorkspaceClient
    assert.deepEqual(await runLayoutCommand(client, command, epoch), { revision: 10 })
    assert.deepEqual(seen, [
      {
        layoutId,
        envelope,
        expectedRevision: 9,
        idempotencyEpoch: epoch,
        idempotencyKey: key
      }
    ])
    await writeFile(path, '{')
    await assert.rejects(() => layoutRequest(command, epoch), /UTF-8 JSON envelope/)
    await writeFile(path, 'x'.repeat(256 * 1024 + 1))
    await assert.rejects(() => layoutRequest(command, epoch), /no larger than 256 KiB/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await test(
  'layout import rejects a FIFO without waiting for a writer',
  {
    skip: process.platform !== 'linux' && process.platform !== 'darwin'
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'agent-workspace-layout-cli-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const path = join(root, 'layout.json')
    const probe = join(root, 'probe.mjs')
    execFileSync('mkfifo', [path], { timeout: 5_000, killSignal: 'SIGKILL' })
    await build({
      stdin: {
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        contents: `
        import assert from 'node:assert/strict'
        import { layoutRequest, parseLayoutCommand } from './layout-commands'

        const [path, layoutId, epoch] = process.argv.slice(2)
        const command = parseLayoutCommand([
          'layout', 'import', '--layout-id', layoutId, '--file', path, '--expected-revision', '1'
        ], '/private/session')
        await assert.rejects(() => layoutRequest(command, epoch), {
          message: 'Layout import requires a regular file no larger than 256 KiB'
        })
      `
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: probe
    })

    const run = spawnSync(process.execPath, [probe, path, layoutId, epoch], {
      encoding: 'utf8',
      timeout: 5_000,
      killSignal: 'SIGKILL'
    })
    assert.ifError(run.error)
    assert.equal(run.status, 0, run.stderr)
  }
)

await test('layout flags reject incomplete and invalid save requests', async () => {
  assert.throws(
    () =>
      parse(['layout', 'save', '--layout-id', layoutId, '--name', 'x', '--expected-revision', '1']),
    /--workspace-id is required/
  )
  assert.throws(
    () => parse(['layout', 'import', '--layout-id', layoutId, '--expected-revision', '1']),
    /--file is required/
  )
  await assert.rejects(
    () =>
      layoutRequest(
        parse([
          'layout',
          'save',
          '--layout-id',
          layoutId,
          '--name',
          'x',
          '--workspace-id',
          first,
          '--workspace-id',
          first,
          '--expected-revision',
          '1'
        ]),
        epoch
      ),
    /saved-layout workspace IDs must be unique/
  )
  await assert.rejects(
    () =>
      layoutRequest(
        parse(['layout', 'delete', '--layout-id', layoutId, '--expected-revision', '1e3']),
        epoch
      ),
    /--expected-revision must be a nonnegative safe integer/
  )
})
