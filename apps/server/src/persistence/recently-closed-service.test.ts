import type { DurableApplicationState } from '@agent-workspace/contracts'
import { expect, it } from 'vitest'

import type { ApplicationStateStore } from './application-state-store'
import { RecentlyClosedService } from './recently-closed-service'

it('reuses sidebar descriptors across page sizes and invalidates them when the revision changes', async () => {
  const firstId = '00000000-0000-4000-8000-000000000001'
  const browserId = '00000000-0000-4001-8000-000000000002'
  const lastId = '00000000-0000-4002-8000-000000000003'
  const workspaceId = '00000000-0000-4000-8000-000000000004'
  const terminalRestore = {
    kind: 'terminal',
    authorized_root_id: workspaceId,
    root_relative_cwd: '',
    rows: 24,
    cols: 80
  } as const
  const recentlyClosed = [lastId, browserId, firstId].map((id, index) => ({
    id,
    itemKind: 'tab' as const,
    priorWorkspaceId: workspaceId,
    priorTabId: id,
    contentKind: id === browserId ? ('browser' as const) : ('terminal' as const),
    title: `Closed tab ${index}`,
    closedAt: 42 + index,
    restore:
      id === browserId
        ? ({ kind: 'browser', url: 'https://example.com/' } as const)
        : terminalRestore
  })) satisfies DurableApplicationState['recentlyClosed']
  let revision = 7
  const store = {
    readSnapshot: () => ({ revision, recentlyClosed }),
    exclusive: async <T>(operation: () => T | Promise<T>) => operation(),
    findTabReopenReplay: () => undefined
  } as unknown as ApplicationStateStore
  const service = new RecentlyClosedService(store)

  const firstPage = service.listSidebar({ limit: 2 })
  expect(firstPage.records.map((record) => record.recentlyClosedId)).toEqual([firstId, browserId])
  expect(firstPage.nextCursor).toBe(browserId)

  const fullPage = service.listSidebar({ limit: 3 })
  expect(fullPage.records.map((record) => record.recentlyClosedId)).toEqual([
    firstId,
    browserId,
    lastId
  ])
  expect(fullPage.nextCursor).toBeUndefined()
  expect(fullPage.records.slice(0, 2)).toEqual(firstPage.records)
  const browser = firstPage.records[1]!
  expect(browser).toMatchObject({ action: 'reopenBrowser', label: 'Closed tab 1', revision: 7 })

  const reopen = {
    closedItemId: browserId,
    authorizedDescriptorId: browser.authorizedDescriptorId,
    action: browser.action,
    expectedClosedRevision: revision,
    expectedRevision: revision,
    idempotencyEpoch: firstId,
    idempotencyKey: lastId,
    target: {
      windowId: firstId,
      workspaceId,
      paneId: lastId,
      destinationIndex: 0,
      expectedWindowRevision: 1
    }
  }
  await expect(
    service.reopenFromSidebar({ ...reopen, action: 'reopenTerminal' })
  ).rejects.toMatchObject({
    code: 'stale_revision'
  })

  revision += 1
  await expect(service.reopenFromSidebar(reopen)).rejects.toMatchObject({ code: 'stale_revision' })
  const refreshed = service.listSidebar({ limit: 2 }).records[1]!
  expect(refreshed).toMatchObject({
    recentlyClosedId: browserId,
    action: 'reopenBrowser',
    revision
  })
  expect(refreshed.authorizedDescriptorId).not.toBe(browser.authorizedDescriptorId)
  await expect(service.reopenFromSidebar(reopen)).rejects.toMatchObject({ code: 'unauthorized' })
})
