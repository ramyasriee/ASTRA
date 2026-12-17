import { useEffect, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import type { ShipmentStatus, ShipmentSummary } from '../lib/types'

interface LiveMapProps {
  shipments: ShipmentSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
}

const STATUS_COLORS: Record<ShipmentStatus, string> = {
  on_time: '#22C55E',
  at_risk: '#EF4444',
  silent: '#F59E0B',
  delivered: '#38BDF8',
}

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

export function LiveMap({ shipments, selectedId, onSelect }: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const mapLoadedRef = useRef(false)
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map())
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_RASTER_STYLE,
      center: [-75.8, 41.4],
      zoom: 6.2,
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
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 3.5, 1.5],
          'line-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.95, 0.4],
          'line-dasharray': [2, 2],
        },
      })
    })

    mapRef.current = map

    return () => {
      mapLoadedRef.current = false
      markersRef.current.forEach((m) => m.remove())
      markersRef.current.clear()
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Sync routes & truck markers whenever shipments or selectedId changes
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (mapLoadedRef.current) {
      const source = map.getSource('routes') as maplibregl.GeoJSONSource | undefined
      if (source) {
        source.setData({
          type: 'FeatureCollection',
          features: shipments.map((s) => ({
            type: 'Feature',
            properties: {
              id: s.id,
              color: STATUS_COLORS[s.status],
              selected: s.id === selectedId,
            },
            geometry: {
              type: 'LineString',
              coordinates: s.route.map(([lat, lng]) => [lng, lat]),
            },
          })),
        })
      }
    }

    const activeIds = new Set(shipments.map((s) => s.id))
    for (const [id, marker] of markersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove()
        markersRef.current.delete(id)
      }
    }

    for (const shipment of shipments) {
      const color = STATUS_COLORS[shipment.status]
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
        dot.style.transform = isSelected ? 'scale(1.35)' : 'scale(1)'
        dot.style.boxShadow = isSelected ? '0 0 0 4px rgba(246,241,231,0.45)' : '0 2px 6px rgba(0,0,0,0.6)'
      }
    }
  }, [shipments, selectedId])

  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg border-2 border-[#3A3128] bg-[#14171A] shadow-md">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 rounded bg-[#1E1B18]/85 px-2.5 py-1.5 text-[11px] font-medium text-[#F6F1E7] backdrop-blur-sm">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#22C55E]" /> On Time
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" /> At Risk
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B]" /> Silent
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8]" /> Delivered
        </span>
      </div>
    </div>
  )
}
