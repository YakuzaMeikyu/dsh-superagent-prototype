import { CN_HOLIDAY_FALLBACK_DATES } from './cn-holidays.ts'

export type PricePeriod = 'peak' | 'off_peak'

export const DEEPSEEK_PRICING_SOURCE_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing'
export const DEEPSEEK_PRICE_VERSION = 'deepseek-2026-12'
export const DEEPSEEK_PEAK_SCHEDULE = {
  utcOffsetMinutes: 480,
  weekdays: [1, 2, 3, 4, 5],
  windows: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }],
  holidays: CN_HOLIDAY_FALLBACK_DATES,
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
export function isDeepSeekPeak(time: number): boolean {
  if (!Number.isFinite(time)) return false
  const local = time + DEEPSEEK_PEAK_SCHEDULE.utcOffsetMinutes * MINUTE_MS
  const day = Math.floor(local / DAY_MS)
  if (!weekdays.has((((day + 4) % 7) + 7) % 7)) return false
  if (holidays.has(localDate(day))) return false
  const minute = Math.floor((local - day * DAY_MS) / MINUTE_MS)
  return windows.some(window => window.start <= minute && minute < window.end)
}
export const pricePeriodAt = (time: number): PricePeriod => isDeepSeekPeak(time) ? 'peak' : 'off_peak'
