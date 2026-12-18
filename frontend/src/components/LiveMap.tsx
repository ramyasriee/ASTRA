import { useCallback, useEffect, useRef, useState } from 'react'
import { LocateFixed } from 'lucide-react'
import maplibregl from 'maplibre-gl'
import { STATUS_META } from '../lib/statusMeta'
import { HubMarker, ShipmentMarker } from './MapMarkers'
import type { HubOut, ShipmentSummary } from '../lib/types'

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
  const [readyMap, setReadyMap] = useState<maplibregl.Map | null>(null)
  const shipmentsRef = useRef<ShipmentSummary[]>(shipments)
  const selectedIdRef = useRef<string | null>(selectedId)

  shipmentsRef.current = shipments
  selectedIdRef.current = selectedId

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

    const lightStyle = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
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
      setReadyMap(map)
    })

    mapRef.current = map

    // Grid expansion and the opening details pane change the map's real size.
    // Resize from the container rather than only from the browser window.
    const resizeObserver = new ResizeObserver(() => map.resize())
    if (containerRef.current) resizeObserver.observe(containerRef.current)

    return () => {
      resizeObserver.disconnect()
      mapLoadedRef.current = false
      setReadyMap(null)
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

  useEffect(() => {
    if (mapRef.current) syncRouteLines(mapRef.current)
  }, [shipments, selectedId, syncRouteLines])

  return (
    <div className="map-shell">
      <div ref={containerRef} aria-label="Delivery map" />
      {readyMap ? <>{shipments.map((shipment) => <ShipmentMarker key={shipment.id} map={readyMap} shipment={shipment} selected={shipment.id === selectedId} onSelect={() => onSelect(shipment.id)} />)}{hubs.map((hub) => <HubMarker key={hub.id} map={readyMap} hub={hub} onSelect={() => onSelectHub?.(hub.id)} />)}</> : null}
      <button type="button" onClick={onResetView} className="map-overlay left-3 top-3 cursor-pointer hover:bg-white">
        <LocateFixed className="h-4 w-4" /> Whole fleet
      </button>
      <div className="map-overlay route-key pointer-events-none bottom-3 left-3 flex-wrap">
        {(Object.entries(STATUS_META) as [keyof typeof STATUS_META, (typeof STATUS_META)[keyof typeof STATUS_META]][]).map(([key, meta]) => (
          <span key={key} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />{meta.label}</span>
        ))}
      </div>
      <div className="map-overlay pointer-events-none bottom-3 right-3 hidden gap-3 sm:flex" title="Solid lines follow roads. Dashed lines are used when a road route is unavailable.">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[var(--ink)]" />Road estimate</span>
        <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-[var(--ink)]" />Direct estimate</span>
      </div>
    </div>
  )
}
