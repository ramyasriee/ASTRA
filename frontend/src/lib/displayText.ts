import type { RiskTier, ShipmentEvent, ShipmentStatus } from './types'

const LABELS: Record<string, string> = {
  on_time: 'On the way', at_risk: 'May arrive late', silent: 'Location unavailable', delivered: 'Delivered',
  healthy: 'Healthy', watch: 'Needs attention', critical: 'Low stock', stocked_out: 'Out of stock',
  cold_start: 'Estimated demand', pending: 'Waiting for approval', approved: 'Approved',
  auto_dispatched: 'Sent automatically', dismissed: 'Not needed', fulfilled: 'Received', resolved: 'Resolved',
  dispatched: 'Delivery started', gps_ping: 'Location updated', eta_delayed: 'Arrival delayed',
  silence_detected: 'Location updates stopped', duplicate: 'Duplicate safely ignored',
}

export function humanize(value: string): string {
  return LABELS[value] ?? value.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
}

export function readableRisk(driver: string): string {
  if (/projected balance|reorder point|deficit/i.test(driver)) return 'Stock is expected to fall below the level needed for upcoming demand.'
  if (/silent/i.test(driver)) return 'A delivery has stopped sending location updates.'
  if (/at.risk|delayed/i.test(driver)) return 'An incoming delivery may arrive later than expected.'
  if (/outage/i.test(driver)) return 'A supplier is currently unavailable.'
  if (/surge|demand/i.test(driver)) return 'Demand is higher than usual.'
  return readableText(driver.split(/[;(]/)[0])
}

export function readableStatus(status: ShipmentStatus | string): string {
  return humanize(status)
}

export function readableText(text: string): string {
  return text
    .replace(/\bSHP-[\w-]+\b/gi, 'the delivery')
    .replace(/\bORD-[\w-]+\b/gi, 'the order')
    .replace(/\bRST-[\w-]+\b/gi, 'this restock')
    .replace(/\bRUN-[\w-]+\b/gi, 'this review')
    .replace(/\bHUB-[\w-]+\b/gi, 'the warehouse')
    .replace(/\bSKU-[\w-]+\b/gi, 'this product')
    .replace(/\bSUP-[\w-]+\b/gi, 'the supplier')
    .replace(/\bSILENT\b/g, 'without location updates')
    .replace(/\bAT RISK\b/g, 'at risk of arriving late')
    .replace(/\bat_risk\b/g, 'at risk of arriving late')
    .replace(/\bon_time\b/g, 'on time')
    .replace(/\bstockout\b/gi, 'stock shortage')
    .replace(/\bCP1\b/g, 'incoming')
    .replace(/\s{2,}/g, ' ')
}

export function riskLabel(tier: RiskTier): string {
  return humanize(tier)
}

export function eventTitle(event: ShipmentEvent): string {
  return humanize(event.type)
}

export function eventDescription(event: ShipmentEvent): string {
  const payload = event.payload
  const text = (key: string) => typeof payload[key] === 'string' ? payload[key] as string : null
  const number = (key: string) => typeof payload[key] === 'number' ? payload[key] as number : null
  if (event.type === 'eta_delayed') {
    const eta = text('eta') ?? text('new_eta')
    return eta ? `Expected arrival moved to ${new Date(eta).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' })}.` : 'The expected arrival time has moved later.'
  }
  if (event.type === 'gps_ping') {
    const accuracy = number('accuracy') ?? number('gps_accuracy_m')
    return accuracy != null ? `The driver’s phone shared its location, accurate to about ${Math.round(accuracy)} metres.` : 'The latest delivery location was received.'
  }
  if (event.type === 'delivered') return 'The delivery was recorded and the destination stock was updated once.'
  if (event.type === 'silence_detected') return 'Location updates have stopped. The last known position is still shown.'
  if (event.type === 'dispatched') return 'The delivery is ready to travel to its destination.'
  const description = text('message') ?? text('reason') ?? text('summary')
  return description ? readableText(description) : 'The delivery record was updated.'
}
