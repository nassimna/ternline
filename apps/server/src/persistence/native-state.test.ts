import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

import { ApplicationStateStore } from './application-state-store'

describe('native Node profile', () => {
  it('expires the oldest idempotency result without updating its tombstone again', async () => {
    const cache = join(homedir(), '.cache')
    mkdirSync(cache, { recursive: true })
    const root = mkdtempSync(join(cache, 'ternline-idempotency-test-'))
    const path = join(root, 'state.sqlite')
    let store: ApplicationStateStore | undefined
    let database: Database.Database | undefined
    try {
      const nativeStore = await ApplicationStateStore.openNative(
        path,
        join(root, 'backup.sqlite'),
        root,
        () => 1
      )
      store = nativeStore
      database = new Database(path, { fileMustExist: true })
      database.exec(`
        CREATE TRIGGER reject_tombstone_update BEFORE UPDATE OF result_json ON idempotency_results
        WHEN OLD.result_json IS NULL
        BEGIN
          SELECT RAISE(ABORT, 'Idempotency tombstone was updated');
        END;
      `)

      const { selectedWorkspaceId: workspaceId } = nativeStore.readSnapshot()
      const idempotencyEpoch = nativeStore.currentIdempotencyEpoch()
      const update = (index: number) => {
        const request = {
          workspaceId,
          name: `Retention test ${index}`,
          expectedRevision: nativeStore.readSnapshot().revision,
          idempotencyEpoch,
          idempotencyKey: randomUUID()
        }
        return { request, result: nativeStore.updateWorkspace(request) }
      }

      const oldest = update(1)
      const retained = update(2)
      database
        .prepare(
          `WITH RECURSIVE seeds(n) AS (VALUES (3) UNION ALL SELECT n + 1 FROM seeds WHERE n < 255)
           INSERT INTO idempotency_results
             (namespace, epoch, idempotency_key, request_hash, result_json, completed_at_ms)
           SELECT namespace, epoch, 'seed-' || n, request_hash, result_json, completed_at_ms
           FROM idempotency_results CROSS JOIN seeds WHERE idempotency_key = ?`
        )
        .run(retained.request.idempotencyKey)
      update(256)
      expect(nativeStore.updateWorkspace(oldest.request)).toEqual({
        ...oldest.result,
        replayed: true
      })

      update(257)
      expect(nativeStore.updateWorkspace(retained.request)).toEqual({
        ...retained.result,
        replayed: true
      })
      expect(() => nativeStore.updateWorkspace(oldest.request)).toThrowError(
        expect.objectContaining({
          code: 'result_expired',
          message: 'Idempotency result has expired'
        })
      )
      update(258)
    } finally {
      database?.close()
      store?.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('commits, reopens, edits and clears a saved SSH workspace', async () => {
    const cache = join(homedir(), '.cache')
    mkdirSync(cache, { recursive: true })
    const root = mkdtempSync(join(cache, 'ternline-ssh-state-test-'))
    const database = join(root, 'state.sqlite')
    const backup = join(root, 'backup.sqlite')
    let store: ApplicationStateStore | undefined
    try {
      store = await ApplicationStateStore.openNative(database, backup, root)
      const ssh = {
        host: 'prod-alias',
        user: 'deploy',
        port: 2222,
        identityFile: '/home/alex/.ssh/key'
      }
      const ids = { workspaceId: randomUUID(), paneId: randomUUID(), tabId: randomUUID() }
      const identity = () => ({
        expectedRevision: store!.readSnapshot().revision,
        idempotencyEpoch: store!.currentIdempotencyEpoch(),
        idempotencyKey: randomUUID()
      })
      const request = {
        name: 'SSH',
        workingDirectory: root,
        ssh,
        initialTerminal: { cwd: root, rows: 24, cols: 80 },
        ...identity()
      }
      expect(store.preflightWorkspaceCreate(request, ids, 2)).toBeNull()
      store.commitWorkspaceCreate(request, ids, 2)
      expect(
        store.readSnapshot().workspaces.find((item) => item.id === ids.workspaceId)?.ssh
      ).toEqual(ssh)
      store.close()
      store = await ApplicationStateStore.openNative(database, backup, root)
      expect(
        store.readSnapshot().workspaces.find((item) => item.id === ids.workspaceId)?.ssh
      ).toEqual(ssh)
      const edited = { host: 'other-host', user: '', port: 22 }
      store.updateWorkspace({ workspaceId: ids.workspaceId, ssh: { value: edited }, ...identity() })
      expect(
        store.readSnapshot().workspaces.find((item) => item.id === ids.workspaceId)?.ssh
      ).toEqual(edited)
      store.updateWorkspace({ workspaceId: ids.workspaceId, ssh: { value: null }, ...identity() })
      expect(
        store.readSnapshot().workspaces.find((item) => item.id === ids.workspaceId)?.ssh
      ).toBeUndefined()
    } finally {
      store?.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('creates a valid durable workspace and reopens it without replacing the database', async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'agent-workspace-native-test-'))
    try {
      const path = join(root, 'state.sqlite')
      const backup = join(root, 'pre-node.sqlite')
      const initial = await ApplicationStateStore.openNative(path, backup, root)
      const snapshot = initial.readSnapshot()
      expect(snapshot.workspaces).toHaveLength(1)
      expect(snapshot.selectedWorkspaceId).toBe(snapshot.workspaces[0]?.id)
      initial.close()
      const reopened = await ApplicationStateStore.openNative(path, backup, root)
      expect(reopened.readSnapshot()).toEqual(snapshot)
      reopened.close()
      expect(existsSync(backup)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
