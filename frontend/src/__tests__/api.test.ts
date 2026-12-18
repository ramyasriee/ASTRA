import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveWsUrl, fetchExceptions, resolveApiBaseUrl, triggerRestockAgent } from '../lib/api'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('API & WebSocket URL resolution', () => {
  it('uses explicit VITE_API_URL and strips trailing slashes', () => {
    expect(resolveApiBaseUrl('https://papertrail-api.onrender.com/')).toBe(
      'https://papertrail-api.onrender.com'
    )
  })

  it('derives ws:// or wss:// /ws/live URL from API base URL', () => {
    expect(deriveWsUrl('http://127.0.0.1:9000')).toBe('ws://127.0.0.1:9000/ws/live')
    expect(deriveWsUrl('https://papertrail-api.onrender.com/')).toBe(
      'wss://papertrail-api.onrender.com/ws/live'
    )
  })

  it('respects explicit WS URL override when provided', () => {
    expect(deriveWsUrl('http://localhost:8000', 'ws://custom:8123/ws/live')).toBe(
      'ws://custom:8123/ws/live'
    )
  })
})

describe('restock agent request', () => {
  it('allows a stock check to finish after the normal 20-second timeout', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      setTimeout(() => {
        if (init?.signal?.aborted) {
          reject(new DOMException('The request timed out.', 'AbortError'))
          return
        }
        resolve(new Response(JSON.stringify({
          action: 'agent_run',
          run_id: 'RUN-1',
          summary: 'Stock check complete.',
          inventory: {},
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      }, 22000)
    })))

    const result = triggerRestockAgent()
    const assertion = expect(result).resolves.toMatchObject({ action: 'agent_run', run_id: 'RUN-1' })
    void assertion.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(22000)
    await assertion
  })

  it('allows an exception scan to finish beyond the former 20-second timeout', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      setTimeout(() => {
        if (init?.signal?.aborted) {
          reject(new DOMException('The request timed out.', 'AbortError'))
          return
        }
        resolve(new Response(JSON.stringify({
          exceptions: [],
          summary: { open: 0, in_progress: 0, resolved: 0, critical: 0 },
          generated_at: '2026-12-18T06:45:00Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      }, 22000)
    })))

    const result = fetchExceptions({ includeResolved: true })
    const assertion = expect(result).resolves.toMatchObject({ exceptions: [] })
    void assertion.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(22000)
    await assertion
  })

  it('explains a stock-check timeout without reporting a delivery failure', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('The request timed out.', 'AbortError')), { once: true })
    })))

    const result = triggerRestockAgent()
    const assertion = expect(result).rejects.toThrow('The stock check is taking longer than expected')
    void assertion.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(90000)
    await assertion
  })
})
