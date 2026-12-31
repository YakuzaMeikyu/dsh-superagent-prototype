import { describe, expect, it } from 'vitest'
import { IntakeConfigSchema, intakeConfigWithHolidays, intakeOpenAt, intakeStatus, nextIntakeChange, processingPaused,
  validTimezone } from '../src/intake.ts'

const config = (value: unknown) => IntakeConfigSchema.parse(value)
const at = (iso: string): number => Date.parse(iso)
const weekday = config({ mode: 'scheduled', timezone: 'Asia/Shanghai', windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }] })
const fridayNight = config({ mode: 'scheduled', timezone: 'Asia/Shanghai', windows: [{ days: [5], start: '22:00', end: '06:00' }] })
const weekend = config({ mode: 'scheduled', timezone: 'Asia/Shanghai', windows: [{ days: [6, 7], allDay: true }] })

describe('intake schedule schema', () => {
  it('defaults to always-open with a Beijing timezone, no windows and no holidays', () => {
    expect(config({})).toEqual({ mode: 'always', timezone: 'Asia/Shanghai', windows: [], holidays: [], autoHolidays: false,
      holidayMode: 'closed' })
  })
  it('requires a window in scheduled mode and valid clocks, weekdays, limits and timezone', () => {
    expect(() => config({ mode: 'scheduled', windows: [] })).toThrow()
    expect(() => config({ mode: 'scheduled', timezone: 'Mars/Olympus', windows: [{ days: [1], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1, 1], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [0], start: '09:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1], start: '24:00', end: '18:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1], start: '09:00', end: '09:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: [{ days: [1], start: '09:00' }] })).toThrow()
    expect(() => config({ mode: 'scheduled', windows: Array.from({ length: 13 }, () => ({ days: [1], start: '09:00', end: '18:00' })) })).toThrow()
  })
  it('accepts all-day windows without clocks and rejects all-day windows with clocks', () => {
    expect(weekend.windows[0]).toEqual({ days: [6, 7], allDay: true })
    expect(() => config({ mode: 'scheduled', windows: [{ days: [6], allDay: true, start: '09:00', end: '18:00' }] })).toThrow()
    const legacy = config({ mode: 'scheduled', windows: [{ days: [1], start: '09:00', end: '18:00' }] })
    expect(legacy.windows[0]).toEqual({ days: [1], allDay: false, start: '09:00', end: '18:00' })
  })
  it('validates holiday dates, duplicates, limits and the holiday rule', () => {
    expect(config({ holidays: ['2026-10-01', '2027-01-01'], autoHolidays: true, holidayMode: 'open' }))
      .toMatchObject({ holidays: ['2026-10-01', '2027-01-01'], autoHolidays: true, holidayMode: 'open' })
    expect(() => config({ holidays: ['2026-02-30'] })).toThrow()
    expect(() => config({ holidays: ['2026-1-1'] })).toThrow()
    expect(() => config({ holidays: ['2026-10-01', '2026-10-01'] })).toThrow()
    expect(() => config({ holidays: Array.from({ length: 367 }, (_, index) =>
      `2027-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String(index % 28 + 1).padStart(2, '0')}`) })).toThrow()
    expect(() => config({ holidayMode: 'sometimes' })).toThrow()
  })
  it('accepts overnight windows and keeps saved windows in always mode', () => {
    expect(fridayNight.windows[0]).toEqual({ days: [5], allDay: false, start: '22:00', end: '06:00' })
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
  it('keeps an all-day window open for the whole local day and closes at local midnight', () => {
    expect(intakeOpenAt(weekend, at('2026-01-09T15:59:00Z'))).toBe(false)
    expect(intakeOpenAt(weekend, at('2026-01-09T16:00:00Z'))).toBe(true)
    expect(intakeOpenAt(weekend, at('2026-01-10T02:00:00Z'))).toBe(true)
    expect(intakeOpenAt(weekend, at('2026-01-11T15:59:00Z'))).toBe(true)
    expect(intakeOpenAt(weekend, at('2026-01-11T16:00:00Z'))).toBe(false)
    expect(intakeOpenAt(weekend, at('2026-01-12T02:00:00Z'))).toBe(false)
    expect(nextIntakeChange(weekend, at('2026-01-10T02:00:00Z'))).toEqual({ at: at('2026-01-11T16:00:00Z'), open: false })
  })
  it('crosses midnight for an overnight window and ends on the next local day', () => {
    expect(intakeOpenAt(fridayNight, at('2026-01-09T13:59:00Z'))).toBe(false)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T14:00:00Z'))).toBe(true)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T21:59:00Z'))).toBe(true)
    expect(intakeOpenAt(fridayNight, at('2026-01-09T22:00:00Z'))).toBe(false)
    expect(intakeOpenAt(fridayNight, at('2026-01-10T03:00:00Z'))).toBe(false)
  })
  it('applies holiday dates as whole-day closed or open exceptions', () => {
    const closed = config({ mode: 'scheduled', timezone: 'Asia/Shanghai',
      windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }], holidays: ['2026-01-05'], holidayMode: 'closed' })
    expect(intakeOpenAt(closed, at('2026-01-05T02:00:00Z'))).toBe(false)
    expect(nextIntakeChange(closed, at('2026-01-05T02:00:00Z'))).toEqual({ at: at('2026-01-06T01:00:00Z'), open: true })
    const open = config({ mode: 'scheduled', timezone: 'Asia/Shanghai',
      windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }], holidays: ['2026-01-05'], holidayMode: 'open' })
    expect(intakeOpenAt(open, at('2026-01-05T12:00:00Z'))).toBe(true)
    expect(nextIntakeChange(open, at('2026-01-05T12:00:00Z'))).toEqual({ at: at('2026-01-05T16:00:00Z'), open: false })
  })
  it('merges synced calendar dates only when automatic holidays are enabled', () => {
    const manual = config({ mode: 'scheduled', timezone: 'Asia/Shanghai',
      windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }], holidays: ['2026-01-02'], autoHolidays: true })
    expect(intakeConfigWithHolidays(manual, ['2026-01-05', '2026-01-02']).holidays).toEqual(['2026-01-02', '2026-01-05'])
    expect(intakeOpenAt(manual, at('2026-01-05T02:00:00Z'), ['2026-01-05'])).toBe(false)
    expect(intakeOpenAt(manual, at('2026-01-05T02:00:00Z'))).toBe(true)
    const off = config({ mode: 'scheduled', timezone: 'Asia/Shanghai',
      windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }], autoHolidays: false })
    expect(intakeOpenAt(off, at('2026-01-05T02:00:00Z'), ['2026-01-05'])).toBe(true)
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
      windows: weekday.windows, holidays: [], autoHolidays: false, holidayMode: 'closed', open: false,
      next: { at: '2026-01-05T01:00:00.000Z', open: true } })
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
