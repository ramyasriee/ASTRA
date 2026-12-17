import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchDashboard, pulseTelemetry } from '../lib/api'
import { adaptDashboard } from '../lib/geo'
import type {
  ConnectionState,
  DashboardKPIs,
  HubLocation,
  RawAlert,
  RawEvent,
  ShipmentSummary,
} from '../lib/types'

const EMPTY_KPIS: DashboardKPIs = {
  total_promises: 0,
  on_time: 0,
  at_risk: 0,
  hold: 0,
  delivered: 0,
  promises_on_track_pct: 100,
}

export function useLiveShipments(autoPulseEnabled: boolean, pulseSpeed: number) {
  const [hubs, setHubs] = useState<HubLocation[]>([])
  const [shipments, setShipments] = useState<ShipmentSummary[]>([])
  const [alerts, setAlerts] = useState<RawAlert[]>([])
  const [events, setEvents] = useState<RawEvent[]>([])
  const [kpis, setKpis] = useState<DashboardKPIs>(EMPTY_KPIS)
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)

  const unmountedRef = useRef(false)

  const refreshFullState = useCallback(async () => {
    try {
      const raw = await fetchDashboard()
      if (unmountedRef.current) return
      const adapted = adaptDashboard(raw)
      setHubs(adapted.hubs)
      setShipments(adapted.shipments)
      setKpis(adapted.kpis)
      setAlerts(raw.alerts ?? [])
      setEvents(raw.events ?? [])
      setError(null)
      setLastUpdatedAt(new Date().toISOString())
    } catch (err) {
      if (unmountedRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to fetch dashboard')
    }
  }, [])

  useEffect(() => {
    unmountedRef.current = false
    void refreshFullState()

    if (typeof EventSource === 'undefined') {
      setConnectionState('connected')
      return
    }

    const es = new EventSource('/api/stream')

    es.onopen = () => {
      if (unmountedRef.current) return
      setConnectionState('connected')
      setError(null)
      void refreshFullState()
    }

    es.onmessage = (evt) => {
      if (unmountedRef.current) return
      try {
        const msg = JSON.parse(evt.data as string) as { type?: string }
        if (msg.type && msg.type !== 'connected') {
          void refreshFullState()
        }
      } catch {
        // Ignore malformed SSE frames
      }
    }

    es.onerror = () => {
      if (unmountedRef.current) return
      setConnectionState('reconnecting')
    }

    return () => {
      unmountedRef.current = true
      es.close()
    }
  }, [refreshFullState])

  // Optional live corridor telemetry pulse so trucks advance automatically during live demo
  useEffect(() => {
    if (!autoPulseEnabled) return
    const intervalMs = Math.max(1000, Math.round(4000 / Math.max(0.5, pulseSpeed)))
    const id = window.setInterval(() => {
      void pulseTelemetry().catch(() => {
        // Ignore transient errors while server restarts
      })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [autoPulseEnabled, pulseSpeed])

  return {
    hubs,
    shipments,
    alerts,
    events,
    kpis,
    connectionState,
    error,
    lastUpdatedAt,
    refreshFullState,
  }
}
