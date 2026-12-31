import { z } from 'zod'
import { LIMITS } from './limits.ts'

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
export const DEFAULT_INTAKE_TIMEZONE = 'Asia/Shanghai'
export const ClockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour HH:MM time')
export const IntakeWindowSchema = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7).refine(days => new Set(days).size === days.length, 'Duplicate weekdays'),
  start: ClockSchema,
  end: ClockSchema,
}).strict().refine(window => window.start !== window.end, 'Start and end must differ')
export type IntakeWindow = z.infer<typeof IntakeWindowSchema>
export const IntakeConfigSchema = z.object({
  mode: z.enum(['always', 'scheduled']).default('always'),
  timezone: z.string().trim().min(1).max(LIMITS.intakeTimezone).refine(validTimezone, 'Use an IANA timezone such as Asia/Shanghai')
    .default(DEFAULT_INTAKE_TIMEZONE),
  windows: z.array(IntakeWindowSchema).max(LIMITS.intakeWindows).default([]),
}).strict().refine(config => config.mode !== 'scheduled' || config.windows.length > 0, 'A scheduled intake needs at least one time window')
export type IntakeConfig = z.infer<typeof IntakeConfigSchema>
export interface IntakeStatus {
  mode: IntakeConfig['mode']
  timezone: string
  windows: IntakeWindow[]
  open: boolean
  next: { at: string; open: boolean } | null
}
export interface IntakeChange { at: number; open: boolean }

const MINUTE_MS = 60_000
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
export function intakeOpenAt(config: IntakeConfig, now: number = Date.now()): boolean {
  if (config.mode === 'always') return true
  const local = zoned(now, config.timezone)
  const minute = local.hour * 60 + local.minute
  const previous = local.weekday === 1 ? 7 : local.weekday - 1
  return config.windows.some(window => {
    const start = clockMinutes(window.start), end = clockMinutes(window.end)
    const startsToday = window.days.includes(local.weekday)
    if (start < end) return startsToday && minute >= start && minute < end
    return (startsToday && minute >= start) || (window.days.includes(previous) && minute < end)
  })
}
export function nextIntakeChange(config: IntakeConfig, now: number = Date.now()): IntakeChange | null {
  if (config.mode !== 'scheduled' || !config.windows.length) return null
  const open = intakeOpenAt(config, now)
  const local = zoned(now, config.timezone)
  const boundaries = new Set<number>()
  for (let offset = -1; offset <= 8; offset++) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + offset))
    const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate()
    const weekday = isoWeekday(year, month, day)
    for (const window of config.windows) {
      if (!window.days.includes(weekday)) continue
      const start = clockMinutes(window.start), end = clockMinutes(window.end)
      boundaries.add(localInstant(year, month, day, start, config.timezone))
      boundaries.add(localInstant(year, month, day, end < start ? end + 24 * 60 : end, config.timezone))
    }
  }
  for (const at of [...boundaries].filter(time => time > now).sort((a, b) => a - b)) {
    const after = intakeOpenAt(config, at)
    if (after !== open) return { at, open: after }
  }
  return null
}
export function intakeStatus(config: IntakeConfig, now: number = Date.now()): IntakeStatus {
  const next = nextIntakeChange(config, now)
  return { mode: config.mode, timezone: config.timezone, windows: config.windows, open: intakeOpenAt(config, now),
    next: next ? { at: new Date(next.at).toISOString(), open: next.open } : null }
}
export function processingPaused(settings: { paused: boolean; intake: IntakeConfig }, now: number = Date.now()): boolean {
  return settings.paused || !intakeOpenAt(settings.intake, now)
}
