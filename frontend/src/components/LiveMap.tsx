import { useCallback, useEffect, useRef } from 'react'
import { LocateFixed } from 'lucide-react'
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
  if (tier === 'stocked_out' || tier === 'critical') return '#EF4444'
  if (tier === 'watch') return '#F59E0B'
  return '#10B981'
}

const DEFAULT_CENTER: [number, number] = [77.45, 12.97]
const DEFAULT_ZOOM = 8.6

const CARTO_API_KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim()

const DARK_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'carto-dark': {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
        'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
        'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
      ],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  layers: [
    {
      id: 'carto-dark-layer',
      type: 'raster',
      source: 'carto-dark',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
}

export function LiveMap({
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

    const initialStyle: string | maplibregl.StyleSpecification = CARTO_API_KEY
      ? `https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json?key=${encodeURIComponent(CARTO_API_KEY)}`
      : DARK_RASTER_STYLE

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyle,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
    })

    let fellBackToRaster = false
    map.on('error', () => {
      if (CARTO_API_KEY && !fellBackToRaster && !mapLoadedRef.current) {
        fellBackToRaster = true
        map.setStyle(DARK_RASTER_STYLE)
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
        'line-width': ['case', ['boolean', ['get', 'selected'], false], 5, 2.5],
        'line-opacity': ['case', ['boolean', ['get', 'selected'], false], 1, 0.75],
      }
      // line-dasharray does not support data-driven expressions in MapLibre.
      map.addLayer({
        id: 'routes-road-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'roadRoute'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#F6F1E7',
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 9, 5],
          'line-opacity': 0.5,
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
        el.setAttribute('aria-label', `Shipment ${shipment.id}`)
        el.className = 'group relative flex items-center justify-center cursor-pointer focus:outline-none'
        el.innerHTML = `
          <span class="marker-dot flex items-center justify-center rounded-full border-2 border-white shadow-lg transition-transform"
                style="width:16px;height:16px;background:${color};">
          </span>
          <span class="marker-label pointer-events-none absolute left-5 whitespace-nowrap rounded bg-[#1E1B18]/90 px-1.5 py-0.5 text-[10px] font-bold text-[#F6F1E7] shadow">
            ${shipment.id}
          </span>
          ${isLivePhone ? '<span class="live-phone-badge pointer-events-none absolute -top-5 whitespace-nowrap rounded border border-cyan-300 bg-cyan-950 px-1 py-0.5 text-[8px] font-black text-cyan-100">LIVE GPS</span>' : ''}
        `
        el.addEventListener('click', (e) => {
          e.stopPropagation()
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
      let liveBadge = el.querySelector('.live-phone-badge') as HTMLElement | null
      if (isLivePhone && !liveBadge) {
        liveBadge = document.createElement('span')
        liveBadge.className = 'live-phone-badge pointer-events-none absolute -top-5 whitespace-nowrap rounded border border-cyan-300 bg-cyan-950 px-1 py-0.5 text-[8px] font-black text-cyan-100'
        liveBadge.textContent = 'LIVE GPS'
        el.appendChild(liveBadge)
      } else if (!isLivePhone && liveBadge) {
        liveBadge.remove()
      }
      const dot = el.querySelector('.marker-dot') as HTMLElement | null
      if (dot) {
        dot.style.background = color
        dot.style.transform = isSelected ? 'scale(1.45)' : 'scale(1)'
        dot.style.boxShadow = isSelected
          ? '0 0 0 5px rgba(246,241,231,0.55)'
          : '0 2px 6px rgba(0,0,0,0.6)'
      }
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
      }
    }

    for (const hub of hubs) {
      const borderColor = hubTierColor(hub.worst_risk_tier)
      let marker = hubMarkersRef.current.get(hub.id)
      if (!marker) {
        const el = document.createElement('button')
        el.type = 'button'
        el.setAttribute('aria-label', `Hub ${hub.id}`)
        el.className = 'group relative flex items-center justify-center cursor-pointer focus:outline-none'
        el.innerHTML = `
          <span class="hub-box flex items-center justify-center rounded border-2 px-1 py-0.5 font-mono text-[9px] font-black text-[#1E1B18] shadow-md"
                style="background:#F6F1E7;border-color:${borderColor};">
            HUB
          </span>
        `
        el.addEventListener('click', (e) => {
          e.stopPropagation()
          onSelectHubRef.current?.(hub.id)
        })
        marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([hub.lng, hub.lat])
          .addTo(map)
        hubMarkersRef.current.set(hub.id, marker)
      } else {
        marker.setLngLat([hub.lng, hub.lat])
      }
      const box = marker.getElement().querySelector('.hub-box') as HTMLElement | null
      if (box) {
        box.style.borderColor = borderColor
        box.textContent = hub.at_risk_skus > 0 ? `HUB!${hub.at_risk_skus}` : 'HUB'
      }
    }
  }, [hubs])

  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg border-2 border-[#3A3128] bg-[#14171A] shadow-md">
      <div ref={containerRef} className="h-full w-full" />
      <button
        type="button"
        onClick={onResetView}
        className="absolute left-3 top-3 z-10 flex cursor-pointer items-center gap-1 rounded border border-[#5C5248] bg-[#1E1B18]/90 px-2.5 py-1.5 text-[11px] font-bold text-[#F6F1E7] shadow hover:bg-[#2F2A25]"
      >
        <LocateFixed className="h-3.5 w-3.5" /> Reset View
      </button>
      <div className="pointer-events-none absolute right-3 top-3 flex gap-3 rounded border border-[#5C5248] bg-[#1E1B18]/90 px-2.5 py-1.5 font-mono text-[10px] font-bold text-[#F6F1E7] shadow">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 bg-[#F6F1E7]" /> OSRM road estimate</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-[#D4BC8B]" /> Straight-line fallback</span>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 rounded bg-[#1E1B18]/85 px-2.5 py-1.5 text-[11px] font-medium text-[#F6F1E7] backdrop-blur-sm">
        {(Object.entries(STATUS_META) as [keyof typeof STATUS_META, (typeof STATUS_META)[keyof typeof STATUS_META]][]).map(
          ([key, meta]) => (
            <span key={key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
              {meta.label}
            </span>
          )
        )}
      </div>
    </div>
  )
}
