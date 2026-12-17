import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, MapPin, Navigation, Radio, Smartphone, Square, TriangleAlert } from 'lucide-react'
import { connectPhone, deliverPhoneShipment, fetchShipmentDetail, sendPhonePing } from '../lib/api'
import { formatUtcTime } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import type { PhonePosition, ShipmentSummary } from '../lib/types'

const PING_INTERVAL_MS = 5000

export function driverShipmentId(pathname = window.location.pathname): string | null {
  const match = pathname.match(/^\/driver\/([^/]+)\/?$/)
  return match ? decodeURIComponent(match[1]) : null
}

export function DriverPage({ shipmentId }: { shipmentId: string }) {
  const [shipment, setShipment] = useState<ShipmentSummary | null>(null)
  const [deviceLabel, setDeviceLabel] = useState('Demo phone')
  const [tracking, setTracking] = useState(false)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const [remainingKm, setRemainingKm] = useState<number | null>(null)
  const [lastSentAt, setLastSentAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const watchId = useRef<number | null>(null)
  const positionRef = useRef<GeolocationPosition | null>(null)
  const sendingRef = useRef(false)
  const trackingRef = useRef(false)
  const connectedRef = useRef(false)
  const deviceRef = useRef(deviceLabel)
  deviceRef.current = deviceLabel

  // Best-effort screen wake lock. iOS may not support it; the visible warning remains.
  useEffect(() => {
    if (!tracking) return
    type WakeLockSentinelLike = { release: () => Promise<void> }
    const sentinelRef: { current: WakeLockSentinelLike | null } = { current: null }
    let cancelled = false
    const requestWakeLock = async () => {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }
      if (!nav.wakeLock || document.visibilityState !== 'visible') return
      try {
        const next = await nav.wakeLock.request('screen')
        if (cancelled) await next.release()
        else sentinelRef.current = next
      } catch { /* Screen wake lock is optional and browser-dependent. */ }
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') void requestWakeLock() }
    void requestWakeLock()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      if (sentinelRef.current) void sentinelRef.current.release().catch(() => undefined)
    }
  }, [tracking])

  useEffect(() => {
    fetchShipmentDetail(shipmentId)
      .then((res) => setShipment(res.shipment))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load shipment'))
  }, [shipmentId])

  const payload = useCallback((fix: GeolocationPosition): PhonePosition => ({
    lat: fix.coords.latitude,
    lng: fix.coords.longitude,
    accuracy: fix.coords.accuracy,
    client_time: new Date(fix.timestamp).toISOString(),
    device_label: deviceRef.current.trim() || 'Live phone',
  }), [])

  const stopWatching = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    watchId.current = null
    trackingRef.current = false
    setTracking(false)
  }, [])

  const sendPosition = useCallback(async (fix: GeolocationPosition, connect = false) => {
    if (sendingRef.current) return
    sendingRef.current = true
    const connecting = connect || !connectedRef.current
    try {
      const action = connecting ? connectPhone : sendPhonePing
      const res = await action(shipmentId, payload(fix))
      setShipment(res.shipment)
      connectedRef.current = true
      setRemainingKm(res.remaining_km)
      setLastSentAt(new Date().toISOString())
      setError(null)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'GPS upload failed'
      if (message.includes('no connected phone') || message.includes('not found')) {
        connectedRef.current = false // Reset/release invalidates this driver's ownership.
      }
      setError(`${message} — will retry; keep this page open.`)
    } finally {
      sendingRef.current = false
    }
  }, [payload, shipmentId])

  const startTracking = useCallback(() => {
    setError(null)
    if (!navigator.geolocation) {
      setError('This browser does not support GPS. Use a phone browser with location enabled.')
      return
    }
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      async (fix) => {
        positionRef.current = fix
        setPosition(fix)
        setTracking(true)
        trackingRef.current = true
        await sendPosition(fix, true)
        if (!trackingRef.current) return
        watchId.current = navigator.geolocation.watchPosition(
          (nextFix) => {
            positionRef.current = nextFix
            setPosition(nextFix)
          },
          (geoError) => setError(`GPS error: ${geoError.message}. Enable precise location and keep the screen on.`),
          { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
        )
        setBusy(false)
      },
      (geoError) => {
        setBusy(false)
        setError(`Location permission needed: ${geoError.message}. Allow location in browser settings, then retry.`)
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }, [sendPosition])

  // One five-second sender: watchPosition only captures fixes; it never writes to the server.
  useEffect(() => {
    if (!tracking) return
    const timer = window.setInterval(() => {
      if (trackingRef.current && positionRef.current) void sendPosition(positionRef.current)
    }, PING_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [tracking, sendPosition])

  useEffect(() => () => {
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    trackingRef.current = false
  }, [])

  const markDelivered = async () => {
    const fix = positionRef.current
    if (!fix || !window.confirm(`Confirm delivery for ${shipmentId}? This updates destination inventory.`)) return
    setBusy(true)
    try {
      const res = await deliverPhoneShipment(shipmentId, payload(fix))
      setShipment(res.shipment)
      setRemainingKm(0)
      setError(null)
      stopWatching()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delivery confirmation failed')
    } finally {
      setBusy(false)
    }
  }

  const delivered = shipment?.status === 'delivered'

  return (
    <main className="min-h-screen bg-[#F6F1E7] px-4 py-6 text-[#1E1B18]">
      <div className="mx-auto max-w-lg space-y-4">
        <header className="flex items-center gap-3 border-b-2 border-[#D4BC8B] pb-4">
          <div className="flex h-12 w-12 items-center justify-center rounded border-2 border-[#1E1B18] bg-[#F2E4C6] shadow-[2px_2px_0px_#1E1B18]">
            <Smartphone className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-black">PAPERTRAIL DRIVER</h1>
            <p className="font-mono text-xs text-[#5C5248]">Real phone GPS · {shipmentId}</p>
          </div>
        </header>

        <section className="manila-card space-y-3 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-lg font-black">{shipmentId}</span>
            {shipment && <span className={`${STATUS_META[shipment.status].pillClass} rounded px-2 py-1 font-mono text-xs font-bold uppercase`}>{STATUS_META[shipment.status].label}</span>}
          </div>
          {shipment ? (
            <>
              <div className="text-sm font-bold">{shipment.customer}</div>
              <div className="text-xs text-[#5C5248]">{shipment.quantity} × {shipment.product}</div>
              <div className="flex items-start gap-2 border-t border-[#DFC99B] pt-3 text-sm">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{shipment.destination}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                <div><div className="text-[#786B5D]">PROMISED BY</div><strong>{formatUtcTime(shipment.due_at)}</strong></div>
                <div><div className="text-[#786B5D]">LIVE ETA</div><strong>{formatUtcTime(shipment.eta)}</strong></div>
              </div>
            </>
          ) : <p className="text-sm">Loading delivery assignment…</p>}
        </section>

        {!delivered && (
          <section className="rounded-lg border-2 border-[#D4BC8B] bg-[#EFE5D1] p-4">
            <label className="block font-mono text-xs font-bold uppercase text-[#5C5248]" htmlFor="device-label">Driver / phone name</label>
            <input id="device-label" value={deviceLabel} onChange={(e) => setDeviceLabel(e.target.value)} disabled={tracking} maxLength={80}
              className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-3 py-2 text-sm disabled:opacity-70" />

            {!tracking ? (
              <button type="button" disabled={busy || !shipment} onClick={startTracking}
                className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded border-2 border-emerald-950 bg-emerald-700 px-4 py-3 font-bold text-white disabled:opacity-50">
                <Navigation className="h-5 w-5" /> {busy ? 'Waiting for GPS…' : shipment?.telemetry_source === 'phone' ? 'Reconnect Phone' : 'Start Live Delivery'}
              </button>
            ) : (
              <button type="button" onClick={stopWatching}
                className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded border-2 border-[#3A3128] bg-[#F6F1E7] px-4 py-3 font-bold">
                <Square className="h-4 w-4" /> Stop Sending GPS
              </button>
            )}

            <div className="mt-4 rounded border border-cyan-700 bg-cyan-50 p-3 text-xs">
              <div className="flex items-center gap-2 font-mono font-black uppercase text-cyan-950"><Radio className="h-4 w-4" /> {tracking ? 'Phone GPS active' : 'Phone not connected'}</div>
              <p className="mt-2 text-cyan-950">Keep this page open and your screen on. GPS uploads every 5 seconds. Closing or locking the phone can pause location.</p>
              {position && <p className="mt-2 font-mono">{position.coords.latitude.toFixed(5)}, {position.coords.longitude.toFixed(5)} · ±{Math.round(position.coords.accuracy)}m</p>}
              {lastSentAt && <p className="mt-1 font-mono">Last accepted: {formatUtcTime(lastSentAt)}</p>}
              {remainingKm !== null && <p className="mt-1 font-mono">{shipment?.route_provider === 'osrm_road_estimate' ? 'Road route' : 'Straight-line'} remaining: {remainingKm.toFixed(2)} km</p>}
              {shipment && <p className="mt-1 font-mono">{shipment.route_provider === 'osrm_road_estimate' ? 'OSRM road estimate · no live traffic' : 'Straight-line ETA fallback'}</p>}
            </div>
          </section>
        )}

        {error && <div role="alert" className="flex gap-2 rounded border-2 border-red-700 bg-red-100 p-3 text-sm font-semibold text-red-900"><TriangleAlert className="h-5 w-5 shrink-0" />{error}</div>}

        {tracking && !delivered && (
          <button type="button" disabled={busy || !position} onClick={() => void markDelivered()}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded border-2 border-sky-950 bg-sky-700 px-4 py-3 font-bold text-white disabled:opacity-50">
            <CheckCircle2 className="h-5 w-5" /> Confirm Delivered &amp; Credit Stock
          </button>
        )}
        {delivered && <div className="rounded border-2 border-emerald-800 bg-emerald-100 p-4 text-center font-bold text-emerald-950"><CheckCircle2 className="mx-auto mb-2 h-8 w-8" />Delivery recorded. Destination inventory updated.</div>}

        <p className="text-center font-mono text-[10px] leading-relaxed text-[#786B5D]">GPS coordinates are used for this shipment demo. Road geometry and ETA use OSRM when available, with a straight-line fallback. No live traffic feed.</p>
      </div>
    </main>
  )
}
