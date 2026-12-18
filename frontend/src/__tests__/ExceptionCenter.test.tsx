import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExceptionCenter } from '../components/ExceptionCenter'
import type { ExceptionCase, ExceptionListResponse } from '../lib/types'

const CASE: ExceptionCase = {
  id: 'EXC-SHIPMENT-SHP-101', kind: 'shipment', subject_id: 'SHP-101',
  title: 'Koramangala Tech Press: delivery at risk', summary: 'SHP-101 may miss its promised arrival.',
  evidence: { Shipment: 'SHP-101', Customer: 'Koramangala Tech Press', 'Promised arrival': '2026-12-17T09:30:00Z', 'Estimated arrival': '2026-12-17T11:00:00Z' },
  severity: 'high', status: 'open', assignee: null, version: 1, signal_active: true,
  first_seen_at: '2026-12-17T08:00:00Z', last_signal_at: '2026-12-17T08:00:00Z', signal_cleared_at: null,
  updated_at: '2026-12-17T08:00:00Z', resolved_at: null, shipment_id: 'SHP-101', hub_id: null, sku_id: null, supplier_id: null, activities: [],
}
const STOCK_CASE: ExceptionCase = {
  ...CASE, id: 'EXC-INVENTORY-HUB-ECITY:SKU-COPY-20', kind: 'inventory', subject_id: 'HUB-ECITY:SKU-COPY-20',
  title: 'Electronic City South Hub: Copy Paper', severity: 'critical', shipment_id: null, hub_id: 'HUB-ECITY', sku_id: 'SKU-COPY-20',
}
const response = (cases: ExceptionCase[]): ExceptionListResponse => ({
  exceptions: cases,
  summary: { open: cases.filter((item) => item.status === 'open').length, in_progress: cases.filter((item) => item.status === 'in_progress').length, resolved: cases.filter((item) => item.status === 'resolved').length, critical: cases.filter((item) => item.severity === 'critical').length },
  generated_at: '2026-12-17T08:00:00Z',
})

describe('ExceptionCenter', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(response([CASE, STOCK_CASE])), { status: 200 }))))
  afterEach(() => vi.unstubAllGlobals())

  it('starts work with the current version and shows the saved audit trail', async () => {
    const user = userEvent.setup()
    const started = { ...CASE, status: 'in_progress' as const, assignee: 'Ops North', version: 2, activities: [{ id: 1, type: 'work_started', note: null, assignee: 'Ops North', from_status: 'open' as const, to_status: 'in_progress' as const, created_at: '2026-12-17T08:10:00Z' }] }
    let saved: ExceptionCase | null = null
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body))
        expect(body).toEqual({ expected_version: 1, status: 'in_progress', assignee: 'Ops North' })
        saved = started
        return new Response(JSON.stringify(started), { status: 200 })
      }
      return new Response(JSON.stringify(response([saved ?? CASE, STOCK_CASE])), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<ExceptionCenter onChanged={vi.fn()} onOpenShipment={vi.fn()} onOpenInventory={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: CASE.title })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Owner'), 'Ops North')
    await user.click(screen.getByRole('button', { name: 'Start work' }))
    expect(await screen.findByText('Work started')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resolve case' })).toBeInTheDocument()
  })

  it('requires a reason to resolve and preserves the signal warning', async () => {
    const user = userEvent.setup()
    render(<ExceptionCenter onChanged={vi.fn()} onOpenShipment={vi.fn()} onOpenInventory={vi.fn()} />)
    expect(await screen.findByText('The underlying signal still needs attention.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resolve case' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add a note explaining this decision')
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(0)
    await user.type(screen.getByLabelText('Decision note'), 'Customer accepted the revised arrival.')
    expect(screen.getByRole('button', { name: 'Resolve case' })).toBeEnabled()
  })

  it('filters cases and opens the linked operational workspace', async () => {
    const user = userEvent.setup()
    const onOpenInventory = vi.fn()
    render(<ExceptionCenter onChanged={vi.fn()} onOpenShipment={vi.fn()} onOpenInventory={onOpenInventory} />)
    await screen.findByRole('heading', { name: CASE.title })
    await user.selectOptions(screen.getByLabelText('Filter exception type'), 'inventory')
    expect(screen.getByRole('heading', { name: STOCK_CASE.title })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: CASE.title })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'View stock & restocking' }))
    expect(onOpenInventory).toHaveBeenCalledWith('HUB-ECITY', 'HUB-ECITY:SKU-COPY-20')
  })

  it('shows stale-version errors without presenting false success', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Response(JSON.stringify({ detail: 'This case changed while you were reviewing it. Refresh and try again.' }), { status: 409 })
      return new Response(JSON.stringify(response([CASE])), { status: 200 })
    }))
    render(<ExceptionCenter onChanged={vi.fn()} onOpenShipment={vi.fn()} onOpenInventory={vi.fn()} />)
    await screen.findByRole('heading', { name: CASE.title })
    await user.click(screen.getByRole('button', { name: 'Start work' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This case changed while you were reviewing it')
    expect(screen.getByText('No operator decisions recorded yet. Start work or add a note to create the first entry.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start work' })).toBeEnabled())
  })

  it('does not turn a failed history request into an empty queue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })))
    render(<ExceptionCenter onChanged={vi.fn()} onOpenShipment={vi.fn()} onOpenInventory={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Exception cases could not be refreshed')
    expect(screen.queryByText('No cases match this view')).not.toBeInTheDocument()
  })
})
