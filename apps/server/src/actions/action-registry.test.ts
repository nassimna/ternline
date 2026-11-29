import { describe, expect, it } from 'vitest'

import { ActionRegistry } from './action-registry'

const epoch = '11111111-1111-4111-8111-111111111111'
const ttlMs = 5 * 60 * 1_000
const cursorError = {
  name: 'ActionRegistryError',
  message: 'The action request could not be completed'
}
const invalidCursor = { ...cursorError, code: 'cursor_invalid' }

describe('ActionRegistry.list', () => {
  it('continues in order with a one-use cursor just before expiry', () => {
    let now = 0
    const registry = new ActionRegistry(() => now)
    const first = registry.list({ limit: 2 }, epoch)
    expect(first.definitions.map(({ actionId }) => actionId)).toEqual([
      'desktop.window.focus',
      'workspace.card.pin'
    ])
    expect(first.nextCursor).toEqual(expect.any(String))

    now = ttlMs - 1
    const params = { limit: 2, cursor: first.nextCursor }
    const last = registry.list(params, epoch)
    expect(last.definitions.map(({ actionId }) => actionId)).toEqual([
      'workspace.group.collapse',
      'workspace.group.rename'
    ])
    expect(last.nextCursor).toBeUndefined()
    expect(() => registry.list(params, epoch)).toThrow(expect.objectContaining(invalidCursor))
  })

  it('reports a requested cursor as expired at the TTL boundary and deletes it', () => {
    let now = 0
    const registry = new ActionRegistry(() => now)
    const { nextCursor } = registry.list({ limit: 1 }, epoch)
    const params = { limit: 1, cursor: nextCursor }

    now = ttlMs
    expect(() => registry.list(params, epoch)).toThrow(
      expect.objectContaining({ ...cursorError, code: 'cursor_expired' })
    )
    expect(() => registry.list(params, epoch)).toThrow(expect.objectContaining(invalidCursor))
  })

  it('consumes a cursor rejected for a different epoch', () => {
    const registry = new ActionRegistry(() => 0)
    const { nextCursor } = registry.list({ limit: 1 }, epoch)
    const params = { limit: 1, cursor: nextCursor }
    expect(() => registry.list(params, '22222222-2222-4222-8222-222222222222')).toThrow(
      expect.objectContaining(invalidCursor)
    )
    expect(() => registry.list(params, epoch)).toThrow(expect.objectContaining(invalidCursor))
  })

  it('reports a cursor removed by pruning when the injected clock returns NaN', () => {
    let now = 0
    const registry = new ActionRegistry(() => now)
    const { nextCursor } = registry.list({ limit: 1 }, epoch)

    now = Number.NaN
    expect(() => registry.list({ limit: 1, cursor: nextCursor }, epoch)).toThrow(
      expect.objectContaining(invalidCursor)
    )
  })
})
