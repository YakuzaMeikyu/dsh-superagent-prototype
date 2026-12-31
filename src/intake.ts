import { z } from 'zod'
import { isValidHolidayDate } from './cn-holidays.ts'
import { LIMITS } from './limits.ts'

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
export const DEFAULT_INTAKE_TIMEZONE = 'Asia/Shanghai'
export const ClockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour HH:MM time')
export const HolidayDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine(isValidHolidayDate, 'Use a real calendar date')
export const IntakeWindowSchema = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7).refine(days => new Set(days).size === days.length, 'Duplicate weekdays'),
  allDay: z.boolean().default(false),
  start: ClockSchema.optional(),
  end: ClockSchema.optional(),
}).strict()
  .refine(window => window.allDay || (window.start !== undefined && window.end !== undefined && window.start !== window.end),
    'A timed window needs a start and end that differ')
  .refine(window => !window.allDay || (window.start === undefined && window.end === undefined),
    'An all-day window has no start or end time')
export type IntakeWindow = z.infer<typeof IntakeWindowSchema>
export const HolidayModeSchema = z.enum(['closed', 'open'])
export type HolidayMode = z.infer<typeof HolidayModeSchema>
export const IntakeConfigSchema = z.object({
  mode: z.enum(['always', 'scheduled']).default('always'),
  timezone: z.string().trim().min(1).max(LIMITS.intakeTimezone).refine(validTimezone, 'Use an IANA timezone such as Asia/Shanghai')
    .default(DEFAULT_INTAKE_TIMEZONE),
  windows: z.array(IntakeWindowSchema).max(LIMITS.intakeWindows).default([]),
  holidays: z.array(HolidayDateSchema).max(LIMITS.intakeHolidays)
    .refine(dates => new Set(dates).size === dates.length, 'Duplicate holiday dates').default([]),
  autoHolidays: z.boolean().default(false),
  holidayMode: HolidayModeSchema.default('closed'),
}).strict().refine(config => config.mode !== 'scheduled' || config.windows.length > 0, 'A scheduled intake needs at least one time window')
export type IntakeConfig = z.infer<typeof IntakeConfigSchema>
export interface IntakeStatus {
  mode: IntakeConfig['mode']
  timezone: string
  windows: IntakeWindow[]
  holidays: string[]
  autoHolidays: boolean
  holidayMode: HolidayMode
  open: boolean
  next: { at: string; open: boolean } | null
}
export interface IntakeChange { at: number; open: boolean }

const MINUTE_MS = 60_000
const MAX_NEXT_DAYS = 400
const WEEKLY_NEXT_DAYS = 14
const formatters = new Map<string, Intl.DateTimeFormat>()
interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }
export function validTimezone(timezone: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); return true }
  catch { return false }
}
function formatter(timezone: string): Intl.DateTimeFormat {
  let value = formatters.get(timezone)
  if (!value) {
    value = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit' })
    if (formatters.size >= 64) formatters.delete(formatters.keys().next().value!)
    formatters.set(timezone, value)
  }
  return value
}
const isoWeekday = (year: number, month: number, day: number): number => ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7) + 1
function zoned(time: number, timezone: string): ZonedParts {
  const values: Record<string, number> = {}
  for (const part of formatter(timezone).formatToParts(new Date(time))) if (part.type !== 'literal') values[part.type] = Number(part.value)
  const year = values.year!, month = values.month!, day = values.day!
  return { year, month, day, hour: values.hour!, minute: values.minute!, second: values.second!, weekday: isoWeekday(year, month, day) }
}
const localDate = (parts: ZonedParts): string =>
  `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
const clockMinutes = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number)
  return hours! * 60 + minutes!
}
function offsetAt(time: number, timezone: string): number {
  const local = zoned(time, timezone)
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - Math.floor(time / 1000) * 1000
}
function localInstant(year: number, month: number, day: number, minutes: number, timezone: string): number {
  const target = Date.UTC(year, month - 1, day) + minutes * MINUTE_MS
  let guess = target
  for (let index = 0; index < 4; index++) {
    const next = target - offsetAt(guess, timezone)
    if (next === guess) break
    guess = next
  }
  return guess
}
export function intakeConfigWithHolidays(config: IntakeConfig, calendarDates: readonly string[] = []): IntakeConfig {
  if (!config.autoHolidays || calendarDates.length === 0) return config
  const dates = [...new Set([...config.holidays, ...calendarDates])].sort()
  return { ...config, holidays: dates }
}
function windowOpen(window: IntakeWindow, local: ZonedParts, minute: number, previous: number): boolean {
  if (window.allDay) return window.days.includes(local.weekday)
  const start = clockMinutes(window.start!), end = clockMinutes(window.end!)
  const startsToday = window.days.includes(local.weekday)
  if (start < end) return startsToday && minute >= start && minute < end
  return (startsToday && minute >= start) || (window.days.includes(previous) && minute < end)
}
export function intakeOpenAt(config: IntakeConfig, now: number = Date.now(), calendarDates: readonly string[] = []): boolean {
  if (config.mode === 'always') return true
  const resolved = intakeConfigWithHolidays(config, calendarDates)
  const local = zoned(now, resolved.timezone)
  if (resolved.holidays.includes(localDate(local))) return resolved.holidayMode === 'open'
  const minute = local.hour * 60 + local.minute
  const previous = local.weekday === 1 ? 7 : local.weekday - 1
  return resolved.windows.some(window => windowOpen(window, local, minute, previous))
}
function dayBoundaries(resolved: IntakeConfig, year: number, month: number, day: number, weekday: number): number[] {
  const previous = weekday === 1 ? 7 : weekday - 1
  const boundaries = [localInstant(year, month, day, 0, resolved.timezone)]
  for (const window of resolved.windows) {
    if (window.allDay) continue
    const start = clockMinutes(window.start!), end = clockMinutes(window.end!)
    if (window.days.includes(weekday)) {
      boundaries.push(localInstant(year, month, day, start, resolved.timezone))
      if (end > start) boundaries.push(localInstant(year, month, day, end, resolved.timezone))
    }
    if (window.days.includes(previous) && end < start) boundaries.push(localInstant(year, month, day, end, resolved.timezone))
  }
  return boundaries
}
export function nextIntakeChange(config: IntakeConfig, now: number = Date.now(), calendarDates: readonly string[] = []): IntakeChange | null {
  if (config.mode !== 'scheduled' || !config.windows.length) return null
  const resolved = intakeConfigWithHolidays(config, calendarDates)
  const open = intakeOpenAt(resolved, now)
  const local = zoned(now, resolved.timezone)
  const horizon = resolved.holidays.length > 0 ? MAX_NEXT_DAYS : WEEKLY_NEXT_DAYS
  for (let offset = -1; offset <= horizon; offset++) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + offset))
    const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate()
    const weekday = isoWeekday(year, month, day)
    const boundaries = dayBoundaries(resolved, year, month, day, weekday).filter(time => time > now).sort((a, b) => a - b)
    for (const at of boundaries) {
      const after = intakeOpenAt(resolved, at)
      if (after !== open) return { at, open: after }
    }
  }
  return null
}
export function intakeStatus(config: IntakeConfig, now: number = Date.now(), calendarDates: readonly string[] = []): IntakeStatus {
  const resolved = intakeConfigWithHolidays(config, calendarDates)
  const next = nextIntakeChange(resolved, now)
  return { mode: resolved.mode, timezone: resolved.timezone, windows: resolved.windows, holidays: resolved.holidays,
    autoHolidays: resolved.autoHolidays, holidayMode: resolved.holidayMode, open: intakeOpenAt(resolved, now),
    next: next ? { at: new Date(next.at).toISOString(), open: next.open } : null }
}
export function processingPaused(settings: { paused: boolean; intake: IntakeConfig }, now: number = Date.now(),
  calendarDates: readonly string[] = []): boolean {
  return settings.paused || !intakeOpenAt(settings.intake, now, calendarDates)
}
