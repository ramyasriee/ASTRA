import type { ShipmentStatus } from './types'

export const STATUS_META: Record<
  ShipmentStatus,
  { label: string; color: string; sortRank: number; pillClass: string; isAlert: boolean }
> = {
  silent: {
    label: 'SILENT',
    color: '#F59E0B',
    sortRank: 0,
    pillClass: 'stamp-alert',
    isAlert: true,
  },
  at_risk: {
    label: 'AT RISK',
    color: '#EF4444',
    sortRank: 1,
    pillClass: 'stamp-alert',
    isAlert: true,
  },
  on_time: {
    label: 'On Time',
    color: '#22C55E',
    sortRank: 2,
    pillClass: 'border border-emerald-700 bg-emerald-100 text-emerald-900',
    isAlert: false,
  },
  delivered: {
    label: 'Delivered',
    color: '#38BDF8',
    sortRank: 3,
    pillClass: 'border border-sky-700 bg-sky-100 text-sky-900',
    isAlert: false,
  },
}
