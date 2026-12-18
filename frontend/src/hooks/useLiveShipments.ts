import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchDashboard, fetchInventoryDashboard, getWsUrl } from '../lib/api'
import type {
  ConnectionState,
  DashboardKPIs,
  InventoryDashboardResponse,
  ShipmentSummary,
} from '../lib/types'

interface WsMessage {
  type: 'state_sync' | 'shipment_updated' | 'event_recorded' | 'inventory_updated'
  simulated?: boolean
  dashboard?: {
    simulated: boolean
    kpis: DashboardKPIs
    shipments: ShipmentSummary[]
  }
  inventory?: InventoryDashboardResponse
  shipment?: ShipmentSummary
  kpis?: DashboardKPIs
  shipment_id?: string
}

const EMPTY_KPIS: DashboardKPIs = {
  total_promises: 0,
  on_time: 0,
  at_risk: 0,
  silent: 0,
  delivered: 0,
  promises_on_track_pct: 0,
}

export function useLiveShipments() {
  const [shipments, setShipments] = useState<ShipmentSummary[]>([])
  const [kpis, setKpis] = useState<DashboardKPIs>(EMPTY_KPIS)
  const [inventory, setInventory] = useState<InventoryDashboardResponse | null>(null)
  const [simulated, setSimulated] = useState(true)
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const [auditTickByShipment, setAuditTickByShipment] = useState<Record<string, number>>({})

  const reconnectAttemptRef = useRef(0)
  const reconnectTimerRef = useRef<number | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const unmountedRef = useRef(false)
  const shipmentsRef = useRef<ShipmentSummary[]>([])
  shipmentsRef.current = shipments

  const updateShipment = useCallback((shipment: ShipmentSummary) => {
    const currentShipments = shipmentsRef.current
    const isNew = !currentShipments.some((item) => item.id === shipment.id)
    const nextShipments = [...currentShipments.filter((item) => item.id !== shipment.id), shipment]
    shipmentsRef.current = nextShipments
    setShipments(nextShipments)
    if (isNew) {
      setKpis((current) => {
        const next = { ...current, total_promises: current.total_promises + 1 }
        if (shipment.status === 'on_time') next.on_time += 1
        if (shipment.status === 'at_risk') next.at_risk += 1
        if (shipment.status === 'silent') next.silent += 1
        if (shipment.status === 'delivered') next.delivered += 1
        next.promises_on_track_pct = Math.round(((next.on_time + next.delivered) / next.total_promises) * 1000) / 10
        return next
      })
    }
    setLastUpdatedAt(new Date().toISOString())
  }, [])

  const addShipment = updateShipment

  const refreshFullState = useCallback(async () => {
    try {
      const [data, invData] = await Promise.all([
        fetchDashboard(),
        fetchInventoryDashboard().catch(() => null),
      ])
      if (unmountedRef.current) return
      setShipments(data.shipments)
      setKpis(data.kpis)
      setSimulated(data.simulated)
      if (invData) {
        setInventory(invData)
      }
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
        if (wasReconnect) {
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
            if (msg.inventory) {
              setInventory(msg.inventory)
            }
            setLastUpdatedAt(new Date().toISOString())
          } else if (msg.type === 'inventory_updated' && msg.inventory) {
            setInventory(msg.inventory)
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
            if (typeof msg.simulated === 'boolean') setSimulated(msg.simulated)
            setLastUpdatedAt(new Date().toISOString())
          } else if (msg.type === 'event_recorded' && msg.shipment_id) {
            const sid = msg.shipment_id
            setAuditTickByShipment((prev) => ({ ...prev, [sid]: (prev[sid] ?? 0) + 1 }))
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
    addShipment,
    updateShipment,
    inventory,
    setInventory,
    simulated,
    connectionState,
    error,
    lastUpdatedAt,
    auditTickByShipment,
    refreshFullState,
  }
}
