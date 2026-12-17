export function formatUtcTime(iso: string): string {
  const date = new Date(iso)
  return `${date.toISOString().slice(11, 19)} UTC`
}

export function formatUtcShort(iso: string): string {
  const date = new Date(iso)
  return `${date.toISOString().slice(11, 16)} UTC`
}
