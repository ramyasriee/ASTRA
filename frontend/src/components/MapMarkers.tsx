import { memo, useEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Warehouse } from 'lucide-react'
import maplibregl from 'maplibre-gl'
import { STATUS_META } from '../lib/statusMeta'
import type { HubOut, ShipmentSummary } from '../lib/types'

function useMapMarker(map: maplibregl.Map, longitude: number, latitude: number, label: string, title: string, selected: boolean | undefined, content: React.ReactNode, onSelect: () => void, kind: 'truck' | 'hub') {
  const elementRef = useRef<HTMLButtonElement | null>(null)
  const rootRef = useRef<Root | null>(null)
  const markerRef = useRef<maplibregl.Marker | null>(null)
  const contentRef = useRef(content)
  const onSelectRef = useRef(onSelect)
  contentRef.current = content
  onSelectRef.current = onSelect
  if (!elementRef.current) {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = `map-marker map-${kind}-marker relative flex cursor-pointer items-center justify-center`
    element.addEventListener('click', (event) => { event.stopPropagation(); onSelectRef.current() })
    elementRef.current = element
  }
  useEffect(() => {
    const element = elementRef.current!
    const root = createRoot(element)
    rootRef.current = root
    root.render(contentRef.current)
    const marker = new maplibregl.Marker({ element, anchor: 'center' }).setLngLat([longitude, latitude]).addTo(map)
    markerRef.current = marker
    return () => {
      marker.remove()
      markerRef.current = null
      queueMicrotask(() => {
        if (rootRef.current === root) rootRef.current = null
        root.unmount()
      })
    }
  }, [map])
  useEffect(() => { markerRef.current?.setLngLat([longitude, latitude]) }, [longitude, latitude])
  useEffect(() => {
    const element = elementRef.current!
    element.setAttribute('aria-label', label)
    element.title = title
    element.classList.toggle('is-selected', selected ?? false)
    rootRef.current?.render(content)
  })
}

export const ShipmentMarker = memo(function ShipmentMarker({ map, shipment, selected, onSelect }: { map: maplibregl.Map; shipment: ShipmentSummary; selected: boolean; onSelect: () => void }) {
  useMapMarker(map, shipment.last_lng, shipment.last_lat, `Delivery for ${shipment.customer}`, `${shipment.customer} · ${STATUS_META[shipment.status].label}${shipment.telemetry_source === 'phone' ? ' · Phone location' : ' · Demo movement'}`, selected, <>
    <span className="marker-dot map-truck-dot" style={{ background: STATUS_META[shipment.status].color, boxShadow: shipment.telemetry_source === 'phone' ? '0 0 0 3px rgba(55,121,223,0.22)' : '' }} />
    <span className="map-truck-label pointer-events-none">{shipment.customer}</span>
  </>, onSelect, 'truck')
  return null
})

export const HubMarker = memo(function HubMarker({ map, hub, onSelect }: { map: maplibregl.Map; hub: HubOut; onSelect: () => void }) {
  const color = hub.worst_risk_tier === 'critical' || hub.worst_risk_tier === 'stocked_out' ? '#D65C64' : hub.worst_risk_tier === 'watch' ? '#D99A35' : '#36956E'
  useMapMarker(map, hub.lng, hub.lat, `Warehouse ${hub.name}`, `${hub.name}${hub.at_risk_skus > 0 ? ` · ${hub.at_risk_skus} products need attention` : ''}`, false, <>
    <span className="hub-box" style={{ color }}><Warehouse className="h-3.5 w-3.5" aria-hidden="true" />{hub.at_risk_skus > 0 ? <span className="hub-alert-count">{hub.at_risk_skus}</span> : null}</span>
    <span className="map-hub-label pointer-events-none">{hub.name}</span>
  </>, onSelect, 'hub')
  return null
})
