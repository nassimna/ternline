import { describe, expect, it, vi } from 'vitest'

import { DesktopWindowBinding } from './desktop-window-binding'

describe('DesktopWindowBinding', () => {
  it('owns one ready generation and disposes renderer resources before bounds state', async () => {
    const order: string[] = []
    const stateController = {
      clearClient: vi.fn(() => order.push('clear-client')),
      dispose: vi.fn(() => {
        order.push('state')
        return Promise.resolve()
      })
    }
    const binding = new DesktopWindowBinding(stateController as never)
    const browserViews = { dispose: vi.fn() }
    const client = {} as never
    const otherViews = {} as never
    const otherDispose = vi.fn().mockResolvedValue(undefined)
    expect(() => binding.browserViews).toThrow('not ready')
    binding.replaceReady(client, browserViews as never, () => {
      order.push('renderer')
      return Promise.resolve()
    })
    expect(() => binding.replaceReady({} as never, otherViews, otherDispose)).toThrow(
      new Error('Window renderer is already bound')
    )
    expect(() => binding.replaceNodeExclusive(otherViews, otherDispose)).toThrow(
      new Error('Window renderer is already bound')
    )
    expect(binding.isNodeExclusive).toBe(false)
    expect(binding.browserViews).toBe(browserViews)
    expect(binding.client).toBe(client)

    await binding.dispose()
    await binding.dispose()
    expect(() => binding.replaceReady({} as never, otherViews, otherDispose)).toThrow(
      new Error('Window binding is disposed')
    )
    expect(() => binding.replaceNodeExclusive(otherViews, otherDispose)).toThrow(
      new Error('Window binding is disposed')
    )
    expect(otherDispose).not.toHaveBeenCalled()
    expect(order).toEqual(['renderer', 'clear-client', 'state'])
    expect(stateController.dispose).toHaveBeenCalledOnce()
  })

  it('binds a Node-exclusive renderer without a Rust client and can clear it for a new generation', async () => {
    const stateController = { clearClient: vi.fn(), dispose: vi.fn() }
    const binding = new DesktopWindowBinding(stateController as never)
    const browserViews = { dispose: vi.fn() }
    const dispose = vi.fn().mockResolvedValue(undefined)
    const otherViews = {} as never
    const otherDispose = vi.fn().mockResolvedValue(undefined)

    binding.replaceNodeExclusive(browserViews as never, dispose)
    expect(() => binding.replaceReady({} as never, otherViews, otherDispose)).toThrow(
      new Error('Window renderer is already bound')
    )
    expect(() => binding.replaceNodeExclusive(otherViews, otherDispose)).toThrow(
      new Error('Window renderer is already bound')
    )
    expect(binding.isNodeExclusive).toBe(true)
    expect(binding.browserViews).toBe(browserViews)
    expect(() => binding.client).toThrow('Node-exclusive window has no Rust client')

    await binding.clearReady()
    expect(dispose).toHaveBeenCalledOnce()
    expect(otherDispose).not.toHaveBeenCalled()
    expect(stateController.clearClient).toHaveBeenCalledOnce()
    expect(binding.isNodeExclusive).toBe(false)
    expect(() => binding.browserViews).toThrow('not ready')

    const rustClient = {} as never
    binding.replaceReady(rustClient, browserViews as never, dispose)
    expect(binding.client).toBe(rustClient)
    expect(binding.isNodeExclusive).toBe(false)
  })
})
