import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clock3, MapPin, Navigation, Package, Radio, Smartphone, Square, TriangleAlert } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { connectPhone, deliverPhoneShipment, fetchShipmentDetail, sendPhonePing } from '../lib/api'
import { formatTime } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import type { PhonePosition, ShipmentSummary } from '../lib/types'

const PING_INTERVAL_MS = 5000
const GPS_FIX_MAX_AGE_MS = 20000

export function isDisconnectedError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('no connected phone')
}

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
  const locationStoppedRef = useRef(false)
  const gpsRequestRef = useRef<AbortController | null>(null)
  const lastFixRef = useRef<GeolocationPosition | null>(null)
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
      .catch(() => setError('We couldn’t load this delivery. Check your connection and refresh the page.'))
  }, [shipmentId])

  const payload = useCallback((fix: GeolocationPosition): PhonePosition => ({
    lat: fix.coords.latitude,
    lng: fix.coords.longitude,
    accuracy: fix.coords.accuracy,
    client_time: new Date(fix.timestamp).toISOString(),
    device_label: deviceRef.current.trim() || 'Live phone',
  }), [])

  const stopWatching = useCallback(() => {
    locationStoppedRef.current = true
    gpsRequestRef.current?.abort()
    gpsRequestRef.current = null
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    watchId.current = null
    trackingRef.current = false
    setTracking(false)
    setBusy(false)
  }, [])

  const sendPosition = useCallback(async (fix: GeolocationPosition, connect = false) => {
    if (sendingRef.current || locationStoppedRef.current) return
    sendingRef.current = true
    gpsRequestRef.current?.abort()
    const controller = new AbortController()
    gpsRequestRef.current = controller
    try {
      const action = connect ? connectPhone : sendPhonePing
      const res = await action(shipmentId, payload(fix), controller.signal)
      if (locationStoppedRef.current) return
      setShipment(res.shipment)
      connectedRef.current = true
      setRemainingKm(res.remaining_km)
      setLastSentAt(new Date().toISOString())
      setError(null)
    } catch (err) {
      if (controller.signal.aborted || locationStoppedRef.current) return
      if (isDisconnectedError(err)) {
        connectedRef.current = false
        stopWatching()
        setError('This phone was disconnected by the delivery team. Tap Reconnect my phone to share a fresh location again.')
      } else if (!locationStoppedRef.current) {
        setError('Your location could not be sent. We’ll keep trying. Check your connection and keep this page open.')
      }
    } finally {
      if (gpsRequestRef.current === controller) gpsRequestRef.current = null
      sendingRef.current = false
      setBusy(false)
    }
  }, [payload, shipmentId, stopWatching])

  const startTracking = useCallback(() => {
    setError(null)
    if (!navigator.geolocation) {
      setError('This browser cannot share your location. Use a phone browser with location services turned on.')
      return
    }
    setBusy(true)
    locationStoppedRef.current = false
    connectedRef.current = false
    setShipment((current) => current ? { ...current, telemetry_source: 'phone' } : current)
    navigator.geolocation.getCurrentPosition(
      async (fix) => {
        if (locationStoppedRef.current) return
        positionRef.current = fix
        lastFixRef.current = fix
        setPosition(fix)
        setTracking(true)
        trackingRef.current = true
        await sendPosition(fix, true)
        if (locationStoppedRef.current || !connectedRef.current) return
        watchId.current = navigator.geolocation.watchPosition(
          (nextFix) => {
            lastFixRef.current = nextFix
            setPosition(nextFix)
          },
          () => setError('We can’t get a fresh GPS location. Turn on precise location and keep this page open. The last location is not a live update.'),
          { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
        )
      },
      () => {
        setBusy(false)
        setError('Location permission is needed. Allow precise location in your browser settings, then try again.')
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }, [sendPosition])

  // The watcher receives GPS changes; a separate fresh-fix request drives each
  // five-second upload so a stale cached position is never presented as movement.
  useEffect(() => {
    if (!tracking) return
    const sendFreshPosition = () => {
      if (!trackingRef.current || !connectedRef.current || sendingRef.current) return
      navigator.geolocation.getCurrentPosition(
        (fix) => {
          if (!trackingRef.current || !connectedRef.current) return
          if (fix.timestamp === lastFixRef.current?.timestamp || Date.now() - fix.timestamp > GPS_FIX_MAX_AGE_MS) {
            setError('Waiting for a fresh GPS fix. The last location has not been sent again.')
            return
          }
          positionRef.current = fix
          setPosition(fix)
          void sendPosition(fix)
        },
        () => setError('We can’t get a fresh GPS location. Turn on precise location and keep this page open. The last location is not a live update.'),
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 },
      )
    }
    const timer = window.setInterval(sendFreshPosition, PING_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [tracking, sendPosition])

  useEffect(() => () => {
    locationStoppedRef.current = true
    gpsRequestRef.current?.abort()
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    trackingRef.current = false
  }, [])

  const markDelivered = async () => {
    const fix = positionRef.current
    if (!fix || !window.confirm('Confirm this delivery is complete? The destination stock will be updated once.')) return
    setBusy(true)
    try {
      const res = await deliverPhoneShipment(shipmentId, payload(fix))
      setShipment(res.shipment)
      setRemainingKm(0)
      setError(null)
      stopWatching()
    } catch (err) {
      setError('The delivery could not be recorded. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const delivered = shipment?.status === 'delivered'
  const staleFix = position !== null && Date.now() - position.timestamp > GPS_FIX_MAX_AGE_MS

  return (
    <main className="min-h-screen px-4 py-6 text-[var(--text)]">
      <div className="mx-auto max-w-lg space-y-4">
        <header className="driver-header flex items-center gap-3 px-1 pb-4">
          <BrandMark />
          <div><h1 className="brand-name">ASTRA</h1><p className="section-description">PaperTrail / Your delivery</p></div>
          {shipment ? <span className={`status-pill ${STATUS_META[shipment.status].pillClass} ml-auto`}>{STATUS_META[shipment.status].label}</span> : null}
        </header>
        <section className="surface-card p-5">
          <p className="detail-label">Deliver to</p>
          <p className="driver-page-heading">YOUR<br /><span>DELIVERY</span></p>
          <h2 className="mt-4 text-xl font-bold">{shipment?.customer ?? 'Loading your delivery…'}</h2>
          {shipment ? <>
            <div className="mt-5 flex items-start gap-3 border-t border-[var(--line)] pt-5"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[var(--blue)]" /><div><div className="detail-label">Destination</div><div className="mt-1 text-sm font-semibold">{shipment.destination}</div></div></div>
            <div className="mt-5 flex items-start gap-3"><Package className="mt-0.5 h-5 w-5 shrink-0 text-[var(--muted)]" /><div><div className="detail-label">Products</div><div className="mt-1 text-sm font-semibold">{shipment.quantity} × {shipment.product}</div></div></div>
            <div className="mt-5 grid grid-cols-2 gap-3"><div className="soft-card p-3"><Clock3 className="h-4 w-4 text-[var(--muted)]" /><div className="detail-label mt-2">Promised arrival</div><div className="detail-value">{formatTime(shipment.due_at)}</div></div><div className="soft-card p-3"><Navigation className="h-4 w-4 text-[var(--muted)]" /><div className="detail-label mt-2">Expected arrival</div><div className="detail-value">{formatTime(shipment.eta)}</div></div></div>
          </> : null}
        </section>
        {!delivered ? <section className="surface-card p-5">
          <h2 className="section-title">Share your location</h2><p className="section-description">This lets the delivery team follow your progress.</p>
          <label className="field-label mt-4" htmlFor="device-label">Your name or phone name<input className="text-field" id="device-label" value={deviceLabel} onChange={(event) => setDeviceLabel(event.target.value)} disabled={tracking} maxLength={80} /></label>
          {!tracking ? <button type="button" disabled={busy || !shipment} onClick={startTracking} className="primary-button mt-5 min-h-12 w-full text-sm"><Navigation className="h-5 w-5" />{busy ? 'Finding your location…' : shipment?.telemetry_source === 'phone' ? 'Reconnect my phone' : 'Start delivery'}</button> : <button type="button" onClick={stopWatching} className="secondary-button mt-5 min-h-12 w-full text-sm"><Square className="h-4 w-4" />Pause location sharing</button>}
          <div className="mt-5 border border-[var(--ink)] bg-[var(--accent-soft)] p-4 text-xs leading-relaxed text-[var(--text)]">
            <div className="flex items-center gap-2 font-semibold"><Radio className="h-4 w-4 text-[var(--blue)]" />{tracking ? 'Location sharing is on' : 'Phone not connected'}</div>
            <p className="mt-2 text-[var(--muted)]">Allow precise location. Keep this page open and your screen on. Closing or locking your phone can pause updates.</p>
            {tracking ? <p className="mt-2 text-[var(--muted)]">Your phone requests a fresh location every 5 seconds.</p> : null}
            {position ? <p className="mt-2">Location accurate to about {Math.round(position.coords.accuracy)} metres</p> : null}
            {tracking && staleFix ? <p className="mt-2 text-[var(--amber)]">Waiting for a fresh GPS fix. The last location has not been sent again.</p> : null}
            {lastSentAt ? <p className="mt-1">Last update received at {formatTime(lastSentAt)}</p> : null}
            {remainingKm !== null ? <p className="mt-1 font-semibold">{remainingKm.toFixed(1)} km remaining</p> : null}
          </div>
        </section> : null}
        {error ? <div role="alert" className="inline-alert"><TriangleAlert className="h-5 w-5 shrink-0" />{error}</div> : null}
        {tracking && !delivered ? <button type="button" disabled={busy || !position} onClick={() => void markDelivered()} className="primary-button min-h-12 w-full text-sm"><CheckCircle2 className="h-5 w-5" />Confirm delivery</button> : null}
        {delivered ? <div className="border border-[var(--green)] bg-[var(--green-soft)] p-6 text-center text-[var(--green)]"><CheckCircle2 className="mx-auto mb-3 h-9 w-9" /><h2 className="text-lg font-bold">Delivery complete</h2><p className="mt-2 text-sm">The destination stock has been updated.</p></div> : null}
        <p className="flex items-start justify-center gap-1.5 px-4 text-center text-[11px] leading-relaxed text-[var(--muted)]"><Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0" />Your location is used only for this delivery. Arrival estimates follow roads when available and don’t include live traffic.</p>
      </div>
    </main>
  )
}
