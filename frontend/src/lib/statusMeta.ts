import type { ShipmentStatus } from './types'

export const STATUS_META: Record<
  ShipmentStatus,
  { label: string; description: string; color: string; sortRank: number; pillClass: string; isAlert: boolean }
> = {
  silent: {
    label: 'Location unavailable',
    description: 'No recent location updates',
    color: '#A87522',
    sortRank: 0,
    pillClass: 'status-silent',
    isAlert: true,
  },
  at_risk: {
    label: 'May arrive late',
    description: 'Expected after the promised arrival',
    color: '#F0442E',
    sortRank: 1,
    pillClass: 'status-at_risk',
    isAlert: true,
  },
  on_time: {
    label: 'On the way',
    description: 'Expected by the promised arrival',
    color: '#397258',
    sortRank: 2,
    pillClass: 'status-on_time',
    isAlert: false,
  },
  delivered: {
    label: 'Delivered',
    description: 'Delivery completed',
    color: '#11110F',
    sortRank: 3,
    pillClass: 'status-delivered',
    isAlert: false,
  },
}
