export const CN_HOLIDAY_SOURCE = 'NateScarlet/holiday-cn'
export const CN_HOLIDAY_SOURCE_URL = 'https://github.com/NateScarlet/holiday-cn'

export const CN_HOLIDAY_FALLBACK_DATES = [
  '2026-01-01', '2026-01-02', '2026-01-03', '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23', '2026-04-04', '2026-04-05', '2026-04-06', '2026-05-01',
  '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05', '2026-06-19', '2026-06-20', '2026-06-21', '2026-09-25',
  '2026-09-26', '2026-09-27', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06',
  '2026-10-07', '2027-01-01', '2027-01-02', '2027-01-03', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08',
  '2027-02-09', '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13', '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05', '2027-06-09', '2027-09-15', '2027-10-01',
  '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
]

const DEFAULT_URL_TEMPLATES = [
  'https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json',
  'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json',
]
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000
const RETRY_DELAY_MS = 5 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 8000
const BEIJING_OFFSET_MS = 480 * 60 * 1000
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export interface CnHolidayCalendar {
  dates: string[]
  years: number[]
  source: string
  sourceUrl: string
  fetchedAt: number | null
  stale: boolean
  fallback: boolean
  error: string | null
}

export interface CnHolidayServiceOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  ttlMs?: number
  timeoutMs?: number
  urlTemplates?: string[]
  fallbackDates?: string[]
  source?: string
  sourceUrl?: string
}

interface YearFetchResult {
  year: number
  status: 'ok' | 'unavailable' | 'failed'
  dates?: string[]
  error?: string
}

interface HolidayCache {
  byYear: Map<number, string[]>
  dates: string[]
  years: number[]
  fetchedAt: number
}

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= monthDays[month - 1]!
}

export function isValidHolidayDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value)
  return !!match && isRealCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

function yearsFromDates(dates: string[]): number[] {
  const years = new Set<number>()
  for (const date of dates) {
    if (!isValidHolidayDate(date)) continue
    years.add(Number(date.slice(0, 4)))
  }
  return [...years].sort((a, b) => a - b)
}

export function fallbackCnHolidayCalendar(error: string | null = '中国法定节假日数据源暂不可用，当前使用内置回退列表'): CnHolidayCalendar {
  const dates = [...new Set(CN_HOLIDAY_FALLBACK_DATES)].sort()
  return { dates, years: yearsFromDates(dates), source: CN_HOLIDAY_SOURCE, sourceUrl: CN_HOLIDAY_SOURCE_URL,
    fetchedAt: null, stale: true, fallback: true, error }
}

function beijingYear(nowMs: number): number {
  return new Date(nowMs + BEIJING_OFFSET_MS).getUTCFullYear()
}

function targetYears(nowMs: number): number[] {
  const year = beijingYear(nowMs)
  return [year - 1, year, year + 1]
}

function parseYearPayload(year: number, payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  if (record.year !== year) return null
  if (!Array.isArray(record.days)) return null
  const dates = new Set<string>()
  for (const raw of record.days) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const day = raw as Record<string, unknown>
    if (day.isOffDay !== true) continue
    if (typeof day.date !== 'string' || !isValidHolidayDate(day.date)) continue
    dates.add(day.date)
  }
  return [...dates].sort()
}

export class CnHolidayService {
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly timeoutMs: number
  private readonly urlTemplates: string[]
  private readonly fallbackDates: string[]
  private readonly source: string
  private readonly sourceUrl: string
  private cache: HolidayCache | null = null
  private lastAttemptAt = 0
  private lastError: string | null = null
  private lastStale = false
  private inflight: Promise<CnHolidayCalendar> | null = null

  constructor(options: CnHolidayServiceOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.urlTemplates = options.urlTemplates ?? DEFAULT_URL_TEMPLATES
    this.fallbackDates = [...(options.fallbackDates ?? CN_HOLIDAY_FALLBACK_DATES)]
    this.source = options.source ?? CN_HOLIDAY_SOURCE
    this.sourceUrl = options.sourceUrl ?? CN_HOLIDAY_SOURCE_URL
  }

  peek(): CnHolidayCalendar | null {
    if (!this.cache) return null
    return this.viewFromCache(this.lastStale, this.lastError)
  }

  async get(force = false): Promise<CnHolidayCalendar> {
    const nowMs = this.now()
    if (this.inflight) return this.inflight
    if (!force) {
      if (this.cache && this.lastError === null && !this.lastStale && nowMs - this.cache.fetchedAt < this.ttlMs) {
        return this.viewFromCache(false, null)
      }
      const retryWindow = Math.min(this.ttlMs, RETRY_DELAY_MS)
      if (this.lastAttemptAt > 0 && nowMs - this.lastAttemptAt < retryWindow) {
        return this.cache ? this.viewFromCache(true, this.lastError)
          : this.fallbackCalendar(this.lastError ?? '中国法定节假日数据源暂不可用')
      }
    }
    const run = this.refresh(nowMs)
    this.inflight = run
    try {
      return await run
    } finally {
      if (this.inflight === run) this.inflight = null
    }
  }

  private viewFromCache(stale: boolean, error: string | null): CnHolidayCalendar {
    const cache = this.cache as HolidayCache
    return { dates: [...cache.dates], years: [...cache.years], source: this.source, sourceUrl: this.sourceUrl,
      fetchedAt: cache.fetchedAt, stale, fallback: false, error }
  }

  private fallbackCalendar(error: string | null): CnHolidayCalendar {
    const dates = [...new Set(this.fallbackDates)].sort()
    return { dates, years: yearsFromDates(dates), source: this.source, sourceUrl: this.sourceUrl,
      fetchedAt: null, stale: true, fallback: true, error }
  }

  private async refresh(nowMs: number): Promise<CnHolidayCalendar> {
    this.lastAttemptAt = nowMs
    const years = targetYears(nowMs)
    const results = await Promise.all(years.map(year => this.fetchYear(year)))
    const fetched = results.filter(result => result.status === 'ok' && result.dates)
    const failures = results.filter(result => result.status === 'failed')
    if (fetched.length > 0) {
      const byYear = new Map<number, string[]>()
      for (const result of results) {
        if (result.status === 'ok' && result.dates) {
          byYear.set(result.year, result.dates)
          continue
        }
        const previous = this.cache?.byYear.get(result.year)
        if (previous) byYear.set(result.year, previous)
      }
      const dateSet = new Set<string>()
      for (const list of byYear.values()) for (const date of list) dateSet.add(date)
      const dates = [...dateSet].sort()
      if (dates.length > 0) {
        const error = failures.length > 0
          ? failures.map(result => `${result.year}: ${result.error ?? '同步失败'}`).join('；')
          : null
        this.cache = { byYear, dates, years: [...byYear.keys()].sort((a, b) => a - b), fetchedAt: nowMs }
        this.lastError = error
        this.lastStale = error !== null
        return this.viewFromCache(this.lastStale, this.lastError)
      }
    }
    const error = failures.length > 0
      ? failures.map(result => `${result.year}: ${result.error ?? '同步失败'}`).join('；')
      : `数据源未提供 ${years.join('、')} 年放假安排`
    this.lastError = error
    this.lastStale = true
    if (this.cache) return this.viewFromCache(true, error)
    return this.fallbackCalendar(error)
  }

  private async fetchYear(year: number): Promise<YearFetchResult> {
    let sawNotFound = false
    let hardError = false
    let lastError = '中国法定节假日数据源暂不可用'
    for (const template of this.urlTemplates) {
      const url = template.replaceAll('{year}', String(year))
      try {
        const response = await this.fetchImpl(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        })
        if (response.status === 404 || response.status === 410) {
          sawNotFound = true
          lastError = `HTTP ${response.status}`
          continue
        }
        if (!response.ok) {
          hardError = true
          lastError = `HTTP ${response.status}`
          continue
        }
        const payload = await response.json() as unknown
        const dates = parseYearPayload(year, payload)
        if (dates === null) {
          hardError = true
          lastError = '返回数据格式无效'
          continue
        }
        return { year, status: 'ok', dates }
      } catch (error) {
        hardError = true
        lastError = (error as Error).message || '网络请求失败'
      }
    }
    if (sawNotFound && !hardError) return { year, status: 'unavailable' }
    return { year, status: 'failed', error: lastError }
  }
}
