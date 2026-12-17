import { useCallback, useEffect, useRef } from 'react'
import { Building2, LocateFixed } from 'lucide-react'
import { createRoot, type Root } from 'react-dom/client'
import maplibregl from 'maplibre-gl'
import { STATUS_META } from '../lib/statusMeta'
import type { HubOut, RiskTier, ShipmentSummary } from '../lib/types'

export interface MapFocusRequest {
  id: string
  seq: number
}

interface LiveMapProps {
  shipments: ShipmentSummary[]
  hubs?: HubOut[]
  selectedId: string | null
  focusRequest: MapFocusRequest | null
  resetViewSeq: number
  onSelect: (id: string) => void
  onSelectHub?: (hubId: string) => void
  onResetView: () => void
}

function hubTierColor(tier: RiskTier): string {
  if (tier === 'stocked_out' || tier === 'critical') return '#D65C64'
  if (tier === 'watch') return '#D99A35'
  return '#36956E'
}

const DEFAULT_CENTER: [number, number] = [77.45, 12.97]
const DEFAULT_ZOOM = 8.6

const CARTO_API_KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim()

const LIGHT_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'carto-light': {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png',
        'https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png',
        'https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png',
      ],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  layers: [
    {
      id: 'carto-light-layer',
      type: 'raster',
      source: 'carto-light',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
}

export default function LiveMap({
  shipments,
  hubs = [],
  selectedId,
  focusRequest,
  resetViewSeq,
  onSelect,
  onSelectHub,
  onResetView,
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const mapLoadedRef = useRef(false)
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map())
  const hubMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map())
  const hubRootsRef = useRef<Map<string, Root>>(new Map())
  const shipmentsRef = useRef<ShipmentSummary[]>(shipments)
  const selectedIdRef = useRef<string | null>(selectedId)
  const onSelectRef = useRef(onSelect)
  const onSelectHubRef = useRef(onSelectHub)

  shipmentsRef.current = shipments
  selectedIdRef.current = selectedId
  onSelectRef.current = onSelect
  onSelectHubRef.current = onSelectHub

  const syncRouteLines = useCallback((map: maplibregl.Map) => {
    if (!mapLoadedRef.current) return
    const source = map.getSource('routes') as maplibregl.GeoJSONSource | undefined
    if (!source) return

    source.setData({
      type: 'FeatureCollection',
      features: shipmentsRef.current.map((shipment) => ({
        type: 'Feature',
        properties: {
          id: shipment.id,
          color: STATUS_META[shipment.status].color,
          selected: shipment.id === selectedIdRef.current,
          roadRoute: shipment.route_provider === 'osrm_road_estimate',
        },
        geometry: {
          type: 'LineString',
          coordinates: shipment.route.map(([lat, lng]) => [lng, lat]),
        },
      })),
    })
  }, [])

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const lightStyle = 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json'
    const initialStyle: string | maplibregl.StyleSpecification = CARTO_API_KEY
      ? `${lightStyle}?key=${encodeURIComponent(CARTO_API_KEY)}`
      : lightStyle

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyle,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
    })

    let fellBackToRaster = false
    map.on('error', () => {
      if (!fellBackToRaster && !mapLoadedRef.current) {
        fellBackToRaster = true
        map.setStyle(LIGHT_RASTER_STYLE)
      }
    })

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    map.on('load', () => {
      mapLoadedRef.current = true
      map.addSource('routes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      const routePaint: maplibregl.LineLayerSpecification['paint'] = {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['boolean', ['get', 'selected'], false], 4.5, 2.25],
        'line-opacity': ['case', ['boolean', ['get', 'selected'], false], 1, 0.68],
      }
      // line-dasharray does not support data-driven expressions in MapLibre.
      map.addLayer({
        id: 'routes-road-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'roadRoute'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 8, 5],
          'line-opacity': 0.9,
        },
      })
      map.addLayer({
        id: 'routes-road-line',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'roadRoute'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: routePaint,
      })
      map.addLayer({
        id: 'routes-fallback-line',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'roadRoute'], false],
        paint: { ...routePaint, 'line-dasharray': [2, 2] },
      })
      syncRouteLines(map)
    })

    mapRef.current = map

    return () => {
      mapLoadedRef.current = false
      markersRef.current.forEach((m) => m.remove())
      markersRef.current.clear()
      hubMarkersRef.current.forEach((m) => m.remove())
      hubMarkersRef.current.clear()
      const hubRoots = [...hubRootsRef.current.values()]
      hubRootsRef.current.clear()
      queueMicrotask(() => hubRoots.forEach((root) => root.unmount()))
      map.remove()
      mapRef.current = null
    }
  }, [syncRouteLines])

  // Fly map camera to requested truck once per focusRequest seq
  useEffect(() => {
    const map = mapRef.current
    if (!map || !focusRequest) return
    const target = shipmentsRef.current.find((s) => s.id === focusRequest.id)
    if (!target) return

    if (target.telemetry_source === 'phone' && target.destination_lat != null && target.destination_lng != null) {
      map.fitBounds([
        [Math.min(target.last_lng, target.destination_lng), Math.min(target.last_lat, target.destination_lat)],
        [Math.max(target.last_lng, target.destination_lng), Math.max(target.last_lat, target.destination_lat)],
      ], { padding: 80, maxZoom: 13, duration: 850 })
    } else {
      map.flyTo({
        center: [target.last_lng, target.last_lat],
        zoom: 11.8,
        duration: 850,
      })
    }
  }, [focusRequest])

  // Reset map viewport when requested
  useEffect(() => {
    const map = mapRef.current
    if (!map || resetViewSeq === 0) return
    map.flyTo({
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      duration: 700,
    })
  }, [resetViewSeq])

  // Sync routes & truck markers whenever shipments or selectedId changes
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    syncRouteLines(map)

    const activeIds = new Set(shipments.map((s) => s.id))
    for (const [id, marker] of markersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove()
        const label = marker.getElement().querySelector('.map-truck-label') as HTMLElement | null
        label?.remove()
        markersRef.current.delete(id)
      }
    }

    for (const shipment of shipments) {
      const color = STATUS_META[shipment.status].color
      const isLivePhone = shipment.telemetry_source === 'phone'
      const isSelected = shipment.id === selectedId
      let marker = markersRef.current.get(shipment.id)

      if (!marker) {
        const el = document.createElement('button')
        el.type = 'button'
        el.className = 'map-truck-marker relative flex cursor-pointer items-center justify-center'
        const dot = document.createElement('span')
        dot.className = 'marker-dot map-truck-dot'
        const label = document.createElement('span')
        label.className = 'map-truck-label pointer-events-none'
        el.append(dot, label)
        el.addEventListener('click', (event) => {
          event.stopPropagation()
          onSelectRef.current(shipment.id)
        })
        marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([shipment.last_lng, shipment.last_lat])
          .addTo(map)
        markersRef.current.set(shipment.id, marker)
      } else {
        marker.setLngLat([shipment.last_lng, shipment.last_lat])
      }
      const el = marker.getElement()
      el.setAttribute('aria-label', `Delivery for ${shipment.customer}`)
      el.title = `${shipment.customer} · ${STATUS_META[shipment.status].label}${isLivePhone ? ' · Phone location' : ' · Demo movement'}`
      el.classList.toggle('is-selected', isSelected)
      const dot = el.querySelector('.marker-dot') as HTMLElement | null
      if (dot) {
        dot.style.background = color
        dot.style.boxShadow = isLivePhone ? '0 0 0 3px rgba(55,121,223,0.22)' : ''
      }
      const label = el.querySelector('.map-truck-label') as HTMLElement | null
      if (label) label.textContent = shipment.customer
    }
  }, [shipments, selectedId, syncRouteLines])

  // Sync regional Hub health markers
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const hubIds = new Set(hubs.map((h) => h.id))
    for (const [id, marker] of hubMarkersRef.current.entries()) {
      if (!hubIds.has(id)) {
        marker.remove()
        hubMarkersRef.current.delete(id)
        const hubRoot = hubRootsRef.current.get(id)
        hubRootsRef.current.delete(id)
        if (hubRoot) queueMicrotask(() => hubRoot.unmount())
      }
    }

    for (const hub of hubs) {
      const borderColor = hubTierColor(hub.worst_risk_tier)
      let marker = hubMarkersRef.current.get(hub.id)
      if (!marker) {
        const el = document.createElement('button')
        el.type = 'button'
        el.className = 'relative flex cursor-pointer items-center justify-center'
        const box = document.createElement('span')
        box.className = 'hub-box'
        el.appendChild(box)
        el.addEventListener('click', (event) => {
          event.stopPropagation()
          onSelectHubRef.current?.(hub.id)
        })
        marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([hub.lng, hub.lat])
          .addTo(map)
        hubMarkersRef.current.set(hub.id, marker)
        hubRootsRef.current.set(hub.id, createRoot(box))
      } else {
        marker.setLngLat([hub.lng, hub.lat])
      }
      const el = marker.getElement()
      el.setAttribute('aria-label', `Warehouse ${hub.name}`)
      el.title = `${hub.name}${hub.at_risk_skus > 0 ? ` · ${hub.at_risk_skus} products need attention` : ''}`
      const box = el.querySelector('.hub-box') as HTMLElement | null
      if (box) box.style.color = borderColor
      hubRootsRef.current.get(hub.id)?.render(<>
        <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
        {hub.at_risk_skus > 0 ? <span className="hub-alert-count">{hub.at_risk_skus}</span> : null}
      </>)
    }
  }, [hubs])

  return (
    <div className="map-shell">
      <div ref={containerRef} className="h-full w-full" aria-label="Delivery map" />
      <button type="button" onClick={onResetView} className="map-overlay left-3 top-3 cursor-pointer hover:bg-white">
        <LocateFixed className="h-4 w-4" /> Whole fleet
      </button>
      <div className="map-overlay route-key pointer-events-none bottom-3 left-3 flex-wrap">
        {(Object.entries(STATUS_META) as [keyof typeof STATUS_META, (typeof STATUS_META)[keyof typeof STATUS_META]][]).map(([key, meta]) => (
          <span key={key} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />{meta.label}</span>
        ))}
      </div>
      <div className="map-overlay pointer-events-none bottom-3 right-3 hidden gap-3 sm:flex" title="Solid lines follow roads. Dashed lines are used when a road route is unavailable.">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#7f9cbd]" />Road estimate</span>
        <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-[#7f9cbd]" />Direct estimate</span>
      </div>
    </div>
  )
}
