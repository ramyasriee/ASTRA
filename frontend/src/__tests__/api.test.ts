import { describe, expect, it } from 'vitest'
import { deriveWsUrl, resolveApiBaseUrl } from '../lib/api'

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
