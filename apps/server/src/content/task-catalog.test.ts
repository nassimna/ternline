import { expect, it } from 'vitest'

import { remoteTaskLifecycle } from './task-catalog'

it.each([
  ['created', 'created'],
  ['trustRequired', 'created'],
  ['credentialRequired', 'created'],
  ['connecting', 'created'],
  ['connected', 'running'],
  ['reconnecting', 'created'],
  ['detached', 'detached'],
  ['failed', 'failed'],
  ['closed', 'terminated']
] as const)('maps remote state %s to task lifecycle %s', (state, lifecycle) => {
  expect(remoteTaskLifecycle(state)).toBe(lifecycle)
})
