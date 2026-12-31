import { expect, it } from 'vitest'
import { CN_HOLIDAY_FALLBACK_DATES, CnHolidayService, fallbackCnHolidayCalendar, isValidHolidayDate } from '../src/cn-holidays.ts'

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const payload = (year: number, offDays: string[], workDays: string[] = []) => ({ year,
  days: [...offDays.map(date => ({ date, isOffDay: true })), ...workDays.map(date => ({ date, isOffDay: false }))] })

it('validates real calendar dates and ships a sorted fallback list', () => {
  expect(isValidHolidayDate('2026-10-01')).toBe(true)
  expect(isValidHolidayDate('2026-02-30')).toBe(false)
  expect(isValidHolidayDate('2026-1-1')).toBe(false)
  const fallback = fallbackCnHolidayCalendar()
  expect(fallback.fallback).toBe(true)
  expect(fallback.dates).toEqual([...new Set(CN_HOLIDAY_FALLBACK_DATES)].sort())
  expect(fallback.years).toEqual([2026, 2027])
})

it('fetches the adjacent Beijing years, keeps only off days and caches until the TTL expires', async () => {
  let clock = Date.UTC(2026, 5, 1)
  const calls: string[] = []
  const service = new CnHolidayService({ now: () => clock, ttlMs: 60_000, urlTemplates: ['https://cdn.test/{year}.json'],
    fetchImpl: async input => {
      const year = Number(/(\d{4})\.json$/.exec(String(input))![1])
      calls.push(String(input))
      if (year === 2025) return new Response('not found', { status: 404 })
      return response(payload(year, [year === 2026 ? '2026-10-01' : '2027-01-01'], [`${year}-09-27`]))
    } })
  const first = await service.get()
  expect(first).toMatchObject({ dates: ['2026-10-01', '2027-01-01'], years: [2026, 2027], stale: false, fallback: false, error: null })
  expect(calls.sort()).toEqual(['https://cdn.test/2025.json', 'https://cdn.test/2026.json', 'https://cdn.test/2027.json'])
  await service.get()
  expect(calls).toHaveLength(3)
  clock += 60_001
  await service.get()
  expect(calls).toHaveLength(6)
})

it('keeps previous cached years on partial failures and returns stale data with an error', async () => {
  let clock = Date.UTC(2026, 5, 1)
  let phase = 1
  const service = new CnHolidayService({ now: () => clock, ttlMs: 60_000, urlTemplates: ['https://cdn.test/{year}.json'],
    fetchImpl: async input => {
      const year = Number(/(\d{4})\.json$/.exec(String(input))![1])
      if (phase === 1) return year === 2026 ? response(payload(year, ['2026-10-01'])) : new Response('not found', { status: 404 })
      if (year === 2027) return response(payload(year, ['2027-01-01']))
      if (year === 2026) throw new Error('network down')
      return new Response('not found', { status: 404 })
    } })
  expect((await service.get()).dates).toEqual(['2026-10-01'])
  phase = 2
  clock += 60_001
  const second = await service.get()
  expect(second).toMatchObject({ dates: ['2026-10-01', '2027-01-01'], stale: true })
  expect(second.error).toContain('2026: network down')
  expect(service.peek()).toMatchObject({ dates: ['2026-10-01', '2027-01-01'] })
})

it('falls back to the built-in list when no source is available and caches the failed attempt briefly', async () => {
  let clock = Date.UTC(2026, 11, 31, 16, 30)
  const requested: number[] = []
  const service = new CnHolidayService({ now: () => clock, urlTemplates: ['https://cdn.test/{year}.json'],
    fetchImpl: async input => {
      const year = Number(/(\d{4})\.json$/.exec(String(input))![1])
      requested.push(year)
      return response({ year, days: 'invalid' })
    } })
  const first = await service.get()
  expect(first).toMatchObject({ fallback: true, stale: true, dates: [...new Set(CN_HOLIDAY_FALLBACK_DATES)].sort() })
  expect(first.error).toContain('返回数据格式无效')
  expect(requested.sort()).toEqual([2026, 2027, 2028])
  clock += 1000
  await service.get()
  expect(requested).toHaveLength(3)
})
