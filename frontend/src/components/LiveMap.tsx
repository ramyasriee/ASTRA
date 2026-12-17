import { useCallback, useEffect, useRef } from 'react'
import { LocateFixed } from 'lucide-react'
import maplibregl from 'maplibre-gl'
import { STATUS_META } from '../lib/statusMeta'
import type { HubLocation, ShipmentSummary } from '../lib/types'

export interface MapFocusRequest {
  id: string
  seq: number
}

interface LiveMapProps {
  hubs: HubLocation[]
  shipments: ShipmentSummary[]
  selectedId: string | null
  focusRequest: MapFocusRequest | null
  resetViewSeq: number
  onSelect: (id: string) => void
  onResetView: () => void
}

const DEFAULT_CENTER: [number, number] = [-75.8, 41.9]
const DEFAULT_ZOOM = 6.2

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
  hubs,
  shipments,
  selectedId,
  focusRequest,
  resetViewSeq,
  onSelect,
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

  shipmentsRef.current = shipments
  selectedIdRef.current = selectedId
  onSelectRef.current = onSelect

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
      map.addLayer({
        id: 'routes-line',
        type: 'line',
        source: 'routes',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 3.5, 1.8],
          'line-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.95, 0.45],
          'line-dasharray': [2, 2],
        },
      })
      syncRouteLines(map)
    })

    mapRef.current = map

    return () => {
      mapLoadedRef.current = false
      hubMarkersRef.current.forEach((m) => m.remove())
      hubMarkersRef.current.clear()
      markersRef.current.forEach((m) => m.remove())
      markersRef.current.clear()
      map.remove()
      mapRef.current = null
    }
  }, [syncRouteLines])

  // Render Dunder Mifflin Branch Hubs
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
      if (!hubMarkersRef.current.has(hub.id)) {
        const el = document.createElement('div')
        el.className = 'pointer-events-none flex flex-col items-center'
        el.innerHTML = `
          <span class="rounded border border-[#D4BC8B] bg-[#F2E4C6] px-1.5 py-0.5 font-mono text-[9px] font-black text-[#1E1B18] shadow">
            ${hub.code} · ${hub.city}
          </span>
          <span class="mt-0.5 h-2.5 w-2.5 rotate-45 border border-[#1E1B18] bg-[#FACC15]"></span>
        `
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([hub.lng, hub.lat])
          .addTo(map)
        hubMarkersRef.current.set(hub.id, marker)
      }
    }
  }, [hubs])

  // Fly camera to searched or selected shipment
  useEffect(() => {
    const map = mapRef.current
    if (!map || !focusRequest) return
    const target = shipmentsRef.current.find((s) => s.id === focusRequest.id)
    if (!target) return

    map.flyTo({
      center: [target.last_lng, target.last_lat],
      zoom: 8.2,
      duration: 850,
    })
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

  // Sync routes & truck markers whenever filtered shipments or selectedId changes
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
