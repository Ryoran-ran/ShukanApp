// Arithmetic on civil dates only. Convert instants with the selected IANA zone first.
export function localDate(zone: string, at = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}
export function add(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
export function monday(date: string) {
  return add(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7))
}
export const md = (d: string) => Number(d.slice(5, 7)) + '月' + Number(d.slice(8)) + '日'
export const yearOf = (d: string) => Number(d.slice(0, 4))
export const pad = (n: number) => String(n).padStart(2, '0')
export const age = (baseYear: number, baseAge: number | null, year: number) =>
  baseAge === null ? '' : baseAge + year - baseYear + '歳'
