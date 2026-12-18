const DISPLAY_TIME_ZONE = 'Asia/Kolkata'

const timeFormatter = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: DISPLAY_TIME_ZONE, timeZoneName: 'short',
})

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  timeZone: DISPLAY_TIME_ZONE, timeZoneName: 'short',
})

export function formatTime(iso: string): string {
  return timeFormatter.format(new Date(iso))
}

export function formatTimeShort(iso: string): string {
  return formatTime(iso)
}

export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso))
}

export function formatMoney(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value)
}

export function formatDuration(minutes: number): string {
  const absolute = Math.abs(Math.round(minutes))
  if (absolute < 60) return `${absolute} min`
  const hours = Math.floor(absolute / 60)
  const remainder = absolute % 60
  return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`
}

export function formatPlace(place: string): string {
  return place.split(',')[0].trim()
}
