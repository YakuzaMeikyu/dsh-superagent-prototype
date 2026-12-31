import { describe, expect, it } from 'vitest'
import { IntakeConfigSchema, intakeOpenAt, intakeStatus, nextIntakeChange, processingPaused, validTimezone } from '../src/intake.ts'

const config = (value: unknown) => IntakeConfigSchema.parse(value)
const at = (iso: string): number => Date.parse(iso)
const weekday = config({ mode: 'scheduled', timezone: 'Asia/Shanghai', windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }] })
const fridayNight = config({ mode: 'scheduled', timezone: 'Asia/Shanghai', windows: [{ days: [5], start: '22:00', end: '06:00' }] })

describe('intake schedule schema', () => {
  it('defaults to always-open with a Beijing timezone and no windows', () => {
    expect(config({})).toEqual({ mode: 'always', timezone: 'Asia/Shanghai', windows: [] })
  })
  it('requires a window in scheduled mode and valid clocks, weekdays, limits and timezone', () => {
    expect(() => config({ mode: 'scheduled', windows: [] })).toThrow()
    expect(() => config({ mode: 'scheduled', timezone: 'Mars/Olympus', windows: [{ days: [1], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1, 1], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [0], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1], start: '24:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1], start: '09:00', end: '09:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: Array.from({ length: 13 }, () => ({ days: [1], start: '09:00', end: '18:00' })) })).toThrow()
  })
  it('accepts overnight windows and keeps saved windows in always mode', () => {
    expect(fridayNight.windows[0]).toEqual({ days: [5], start: '22:00', end: '06:00' })
    const always = config({ mode: 'always', windows: [{ days: [1], start: '09:00', end: '18:00' }] })
    expect(always.windows).toHaveLength(1)
    expect(intakeOpenAt(always, at('2026-01-05T00:00:00Z'))).toBe(true)
  })
  it('recognises valid and invalid time zones', () => {
    expect(validTimezone('Asia/Shanghai')).toBe(true)
    expect(validTimezone('UTC')).toBe(true)
    expect(validTimezone('Not/AZone')).toBe(false)
  })
})

describe('intake schedule clock', () => {
  it('opens on selected weekdays from start inclusive to end exclusive in the configured timezone', () => {
    expect(intakeOpenAt(weekday, at('2026-01-05T00:59:00Z'))).toBe(false)
    expect(intakeOpenAt(weekday, at('2026-01-05T01:00:00Z'))).toBe(true)
    expect(intakeOpenAt(weekday, at('2026-01-05T09:59:00Z'))).toBe(true)
    expect(intakeOpenAt(weekday, at('2026-01-05T10:00:00Z'))).toBe(false)
    expect(intakeOpenAt(weekday, at('2026-01-10T02:00:00Z'))).toBe(false)
  })
  it('crosses midnight for an overnight window and ends on the next local day', () => {
    expect(intakeOpenAt(fridayNight, at('2026-01-09T13:59:00Z'))).toBe(false)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T14:00:00Z'))).toBe(true)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T21:59:00Z'))).toBe(true)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T22:00:00Z'))).toBe(false)
    expect(intakeOpenAt(fridayNight, at('2026-01-10T03:00:00Z'))).toBe(false)
  })
  it('applies the timezone offset of the local date, including daylight saving time', () => {
    const newYork = config({ mode: 'scheduled', timezone: 'America/New_York', windows: [{ days: [1], start: '09:00', end: '10:00' }] })
    expect(intakeOpenAt(newYork, at('2026-01-05T13:59:00Z'))).toBe(false)
    expect(intakeOpenAt(newYork, at('2026-01-05T14:00:00Z'))).toBe(true)
    expect(intakeOpenAt(newYork, at('2026-01-05T14:59:00Z'))).toBe(true)
    expect(intakeOpenAt(newYork, at('2026-01-05T15:00:00Z'))).toBe(false)
    expect(intakeOpenAt(newYork, at('2026-07-06T12:59:00Z'))).toBe(false)
    expect(intakeOpenAt(newYork, at('2026-07-06T13:00:00Z'))).toBe(true)
  })
  it('finds the next opening or closing boundary across days and weekends', () => {
    expect(nextIntakeChange(weekday, at('2026-01-05T00:00:00Z'))).toEqual({ at: at('2026-01-05T01:00:00Z'), open: true })
    expect(nextIntakeChange(weekday, at('2026-01-05T03:00:00Z'))).toEqual({ at: at('2026-01-05T10:00:00Z'), open: false })
    expect(nextIntakeChange(weekday, at('2026-01-09T10:00:00Z'))).toEqual({ at: at('2026-01-12T01:00:00Z'), open: true })
    expect(nextIntakeChange(config({}), at('2026-01-05T00:00:00Z'))).toBeNull()
  })
  it('resolves overnight windows and ignores boundaries where the schedule stays open', () => {
    expect(nextIntakeChange(fridayNight, at('2026-01-09T10:00:00Z'))).toEqual({ at: at('2026-01-09T14:00:00Z'), open: true })
    expect(nextIntakeChange(fridayNight, at('2026-01-09T15:00:00Z'))).toEqual({ at: at('2026-01-09T22:00:00Z'), open: false })
    const overlapping = config({ mode: 'scheduled', timezone: 'UTC',
      windows: [{ days: [1], start: '09:00', end: '18:00' }, { days: [1], start: '12:00', end: '14:00' }] })
    expect(nextIntakeChange(overlapping, at('2026-01-05T10:00:00Z'))).toEqual({ at: at('2026-01-05T18:00:00Z'), open: false })
  })
  it('uses the offset on the day of the boundary, including daylight saving time', () => {
    const newYork = config({ mode: 'scheduled', timezone: 'America/New_York', windows: [{ days: [7], start: '09:00', end: '10:00' }] })
    expect(nextIntakeChange(newYork, at('2026-03-08T12:00:00Z'))).toEqual({ at: at('2026-03-08T13:00:00Z'), open: true })
    expect(nextIntakeChange(newYork, at('2026-03-08T13:30:00Z'))).toEqual({ at: at('2026-03-08T14:00:00Z'), open: false })
  })
  it('reports the open state and the next change as an ISO instant', () => {
    expect(intakeStatus(weekday, at('2026-01-05T00:00:00Z'))).toEqual({ mode: 'scheduled', timezone: 'Asia/Shanghai',
      windows: weekday.windows, open: false, next: { at: '2026-01-05T01:00:00.000Z', open: true } })
    expect(intakeStatus(config({}), at('2026-01-05T00:00:00Z'))).toMatchObject({ mode: 'always', open: true, next: null })
  })
  it('pauses processing when a person paused it or the schedule is closed', () => {
    const open = { paused: false, intake: weekday }
    expect(processingPaused(open, at('2026-01-05T01:00:00Z'))).toBe(false)
    expect(processingPaused(open, at('2026-01-05T00:00:00Z'))).toBe(true)
    expect(processingPaused({ paused: true, intake: config({}) }, at('2026-01-05T01:00:00Z'))).toBe(true)
    expect(processingPaused({ paused: false, intake: config({}) }, at('2026-01-05T00:00:00Z'))).toBe(false)
  })
})
