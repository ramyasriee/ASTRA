import { Radio, Smartphone } from 'lucide-react'
import type { TelemetrySource } from '../lib/types'

export function ShipmentSourceBadge({ source }: { source?: TelemetrySource }) {
  const isPhone = source === 'phone'
  const Icon = isPhone ? Smartphone : Radio
  return (
    <span className="source-pill" title={isPhone ? 'Location comes from the driver’s phone' : 'Demonstration movement, not a real vehicle'}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {isPhone ? 'Phone location' : 'Demo movement'}
    </span>
  )
}
