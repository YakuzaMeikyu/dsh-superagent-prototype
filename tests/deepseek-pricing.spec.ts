import { expect, it } from 'vitest'
import { DEEPSEEK_PEAK_SCHEDULE, DEEPSEEK_PRICE_VERSION, isDeepSeekPeak, pricePeriodAt } from '../src/deepseek-pricing.ts'

it('classifies DeepSeek peak hours in Beijing time on weekdays, windows, weekends and public holidays', () => {
  expect(DEEPSEEK_PEAK_SCHEDULE.utcOffsetMinutes).toBe(480)
  expect(DEEPSEEK_PEAK_SCHEDULE.holidays).toHaveLength(62)
  expect(DEEPSEEK_PRICE_VERSION).toBe('deepseek-2026-12')
  // Monday 2026-12-28 in Beijing time.
  expect(pricePeriodAt(Date.parse('2026-12-28T00:59:00Z'))).toBe('off_peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T01:00:00Z'))).toBe('peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T02:00:00Z'))).toBe('peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T03:59:00Z'))).toBe('peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T04:00:00Z'))).toBe('off_peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T05:59:00Z'))).toBe('off_peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T06:00:00Z'))).toBe('peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T09:59:00Z'))).toBe('peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T10:00:00Z'))).toBe('off_peak')
  expect(pricePeriodAt(Date.parse('2026-12-28T12:00:00Z'))).toBe('off_peak')
  // Saturday 2026-12-26 10:00 Beijing is a weekend, so off-peak all day.
  expect(isDeepSeekPeak(Date.parse('2026-12-26T02:00:00Z'))).toBe(false)
  // National Day 2026-10-01 (Thursday) 10:00 Beijing and 2027-05-05 (Wednesday) 10:00 Beijing are holidays.
  expect(isDeepSeekPeak(Date.parse('2026-10-01T02:00:00Z'))).toBe(false)
  expect(isDeepSeekPeak(Date.parse('2027-05-05T02:00:00Z'))).toBe(false)
  expect(isDeepSeekPeak(Number.NaN)).toBe(false)
})
