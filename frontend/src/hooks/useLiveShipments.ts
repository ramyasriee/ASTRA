import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchDashboard, getWsUrl } from '../lib/api'
import type { ConnectionState, DashboardKPIs, ShipmentSummary } from '../lib/types'

interface WsMessage {
  type: 'state_sync' | 'shipment_updated'
  dashboard?: {
    simulated: boolean
    kpis: DashboardKPIs
    shipments: ShipmentSummary[]
  }
  shipment?: ShipmentSummary
  kpis?: DashboardKPIs
}

const EMPTY_KPIS: DashboardKPIs = {
  total_promises: 0,
  on_time: 0,
  at_risk: 0,
  silent: 0,
  delivered: 0,
  promises_on_track_pct: 100,
}

export function useLiveShipments() {
  const [shipments, setShipments] = useState<ShipmentSummary[]>([])
  const [kpis, setKpis] = useState<DashboardKPIs>(EMPTY_KPIS)
  const [simulated, setSimulated] = useState(true)
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)

  const reconnectAttemptRef = useRef(0)
  const reconnectTimerRef = useRef<number | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const unmountedRef = useRef(false)

  const refreshFullState = useCallback(async () => {
    try {
      const data = await fetchDashboard()
      if (unmountedRef.current) return
      setShipments(data.shipments)
      setKpis(data.kpis)
      setSimulated(data.simulated)
      setError(null)
      setLastUpdatedAt(new Date().toISOString())
    } catch (err) {
      if (unmountedRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to fetch shipments')
    }
  }, [])

  useEffect(() => {
    unmountedRef.current = false

    const connect = () => {
      if (unmountedRef.current) return
      setConnectionState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting')

      const ws = new WebSocket(getWsUrl())
      wsRef.current = ws

      ws.onopen = () => {
        if (unmountedRef.current) return
        const wasReconnect = reconnectAttemptRef.current > 0
        reconnectAttemptRef.current = 0
        setConnectionState('connected')
        setError(null)
        // Always refetch full state on connect/reconnect to guarantee zero missed events
        if (wasReconnect) {
          void refreshFullState()
        } else {
          void refreshFullState()
        }
      }

      ws.onmessage = (event) => {
        if (unmountedRef.current) return
        try {
          const msg = JSON.parse(event.data as string) as WsMessage
          if (msg.type === 'state_sync' && msg.dashboard) {
            setShipments(msg.dashboard.shipments)
            setKpis(msg.dashboard.kpis)
            setSimulated(msg.dashboard.simulated)
            setLastUpdatedAt(new Date().toISOString())
          } else if (msg.type === 'shipment_updated' && msg.shipment && msg.kpis) {
            const updated = msg.shipment
            const nextKpis = msg.kpis
            setShipments((prev) => {
              const idx = prev.findIndex((s) => s.id === updated.id)
              if (idx === -1) return [...prev, updated]
              const copy = [...prev]
              copy[idx] = updated
              return copy
            })
            setKpis(nextKpis)
            setLastUpdatedAt(new Date().toISOString())
          }
        } catch {
          // Ignore malformed frame
        }
      }

      ws.onclose = () => {
        if (unmountedRef.current) return
        setConnectionState('reconnecting')
        const attempt = reconnectAttemptRef.current
        reconnectAttemptRef.current = attempt + 1
        const delayMs = Math.min(5000, 750 * Math.pow(1.5, attempt))
        reconnectTimerRef.current = window.setTimeout(connect, delayMs)
      }

      ws.onerror = () => {
        ws.close()
      }
    }

    void refreshFullState()
    connect()

    return () => {
      unmountedRef.current = true
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current)
      }
      wsRef.current?.close()
    }
  }, [refreshFullState])

  return {
    shipments,
    kpis,
    simulated,
    connectionState,
    error,
    lastUpdatedAt,
    refreshFullState,
  }
}
