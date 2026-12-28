/**
 * DeepSeek official peak/off-peak schedule and period classification used for Ticket billing.
 * Prices default to DeepSeek's CNY list prices per million tokens; the holiday snapshot covers 2026-2027.
 */
export type PricePeriod = 'peak' | 'off_peak'

export const DEEPSEEK_PRICING_SOURCE_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing'
export const DEEPSEEK_PRICE_VERSION = 'deepseek-2026-12'
/** DeepSeek peak schedule: Beijing time (UTC+8), Monday-Friday excluding Chinese public holidays, 09:00-12:00 and 14:00-18:00. */
export const DEEPSEEK_PEAK_SCHEDULE = {
  utcOffsetMinutes: 480,
  weekdays: [1, 2, 3, 4, 5],
  windows: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }],
  holidays: [
    '2026-01-01', '2026-01-02', '2026-01-03', '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
    '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23', '2026-04-04', '2026-04-05', '2026-04-06', '2026-05-01',
    '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05', '2026-06-19', '2026-06-20', '2026-06-21', '2026-09-25',
    '2026-09-26', '2026-09-27', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06',
    '2026-10-07', '2027-01-01', '2027-01-02', '2027-01-03', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08',
    '2027-02-09', '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13', '2027-04-03', '2027-04-04', '2027-04-05',
    '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05', '2027-06-09', '2027-09-15', '2027-10-01',
    '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
  ],
} as const
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
const weekdays = new Set<number>(DEEPSEEK_PEAK_SCHEDULE.weekdays)
const holidays = new Set<string>(DEEPSEEK_PEAK_SCHEDULE.holidays)
const clockMinutes = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number)
  return hours! * 60 + minutes!
}
const windows = DEEPSEEK_PEAK_SCHEDULE.windows.map(window => ({ start: clockMinutes(window.start), end: clockMinutes(window.end) }))
const localDate = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)
/**
 * Whether the given epoch-millisecond instant falls in a DeepSeek peak period under the official Beijing-time
 * weekday/window/holiday rule; every other instant is off-peak.
 */
export function isDeepSeekPeak(time: number): boolean {
  if (!Number.isFinite(time)) return false
  const local = time + DEEPSEEK_PEAK_SCHEDULE.utcOffsetMinutes * MINUTE_MS
  const day = Math.floor(local / DAY_MS)
  if (!weekdays.has((((day + 4) % 7) + 7) % 7)) return false
  if (holidays.has(localDate(day))) return false
  const minute = Math.floor((local - day * DAY_MS) / MINUTE_MS)
  return windows.some(window => window.start <= minute && minute < window.end)
}
/** Billing period of an epoch-millisecond instant: `peak` during DeepSeek peak hours, otherwise `off_peak`. */
export const pricePeriodAt = (time: number): PricePeriod => isDeepSeekPeak(time) ? 'peak' : 'off_peak'
