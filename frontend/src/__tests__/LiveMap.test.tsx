import { render, screen, waitFor } from '@testing-library/react'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it, vi } from 'vitest'
import maplibregl from 'maplibre-gl'
import LiveMap from '../components/LiveMap'
import type { HubOut, ShipmentSummary } from '../lib/types'

function makeShipment(id: string, routeProvider: ShipmentSummary['route_provider']): ShipmentSummary {
  return {
    id,
    order_id: `ORD-${id}`,
    supplier_id: 'SUP-01',
    supplier_name: 'Peenya Paper & Pulp Hub',
    customer: 'Test customer',
    product: 'Copy paper',
    quantity: 20,
    value: 100,
    origin: 'Peenya, Bengaluru',
    destination: 'Electronic City, Bengaluru',
    route: [[13.0285, 77.5197], [12.8452, 77.6602]],
    route_provider: routeProvider,
    status: 'on_time',
    promise_status: 'on_time',
    due_at: '2026-12-17T09:30:00.000Z',
    eta: '2026-12-17T09:00:00.000Z',
    last_lat: 13.0285,
    last_lng: 77.5197,
    last_event_at: '2026-12-17T08:00:00.000Z',
  }
}

const hub: HubOut = { id: 'HUB-ECITY', name: 'Electronic City South Hub', region: 'Bengaluru South', lat: 12.8452, lng: 77.6602, worst_risk_tier: 'critical', at_risk_skus: 1, total_on_hand: 135 }

describe('LiveMap route layers', () => {
  it('validates and populates separate road and fallback route layers', async () => {
    const addLayer = vi.spyOn(maplibregl.Map.prototype, 'addLayer')
    const setData = vi.fn()
    vi.spyOn(maplibregl.Map.prototype, 'getSource').mockReturnValue({ setData } as unknown as maplibregl.Source)

    render(
      <LiveMap
        shipments={[
          makeShipment('SHP-ROAD', 'osrm_road_estimate'),
          makeShipment('SHP-FALLBACK', 'straight_line_fallback'),
        ]}
        hubs={[hub]}
        selectedId={null}
        focusRequest={null}
        resetViewSeq={0}
        onSelect={vi.fn()}
        onResetView={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Delivery for Test customer' })).toHaveLength(2)
      expect(screen.getAllByLabelText('Delivery for Test customer')).toHaveLength(2)
      expect(document.querySelectorAll('.map-truck-label')).toHaveLength(2)
      expect(document.querySelector('.map-hub-label')).toHaveTextContent('Electronic City South Hub')
      expect(screen.getByRole('button', { name: 'Warehouse Electronic City South Hub' })).toBeInTheDocument()
      expect(addLayer).toHaveBeenCalledTimes(3)
      expect(setData).toHaveBeenCalled()
    })

    const layers = addLayer.mock.calls.map(([layer]) => layer as maplibregl.LineLayerSpecification)
    for (const layer of layers) {
      expect(validateStyleMin({
        version: 8,
        sources: { routes: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
        layers: [{ ...layer, type: 'line', source: 'routes' }],
      })).toEqual([])
    }

    const routeData = setData.mock.calls[setData.mock.calls.length - 1][0] as {
      features: Array<{ properties: { id: string; roadRoute: boolean } }>
    }
    expect(routeData.features).toHaveLength(2)

    const roadLayer = layers.find((layer) => layer.id === 'routes-road-line')
    const fallbackLayer = layers.find((layer) => layer.id.includes('fallback'))
    expect(roadLayer?.paint?.['line-dasharray']).toBeUndefined()
    expect(fallbackLayer?.paint?.['line-dasharray']).toEqual([2, 2])
    expect(roadLayer?.filter).toEqual(['==', ['get', 'roadRoute'], true])
    expect(fallbackLayer?.filter).toEqual(['==', ['get', 'roadRoute'], false])
  })
})
