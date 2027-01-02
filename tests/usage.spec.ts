import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Store } from '../src/app/store.ts'
import { UsageTracker, bucketsOf, costOf, foldUsageEvent, mainUsage, pricedUsage, sumUsage, ticketUsage, usagePeriodOf,
  type UsageEvent, type UsageState } from '../src/app/usage.ts'
import { KV } from '../src/kv.ts'
import { PricingConfigSchema } from '../src/policy.ts'

const at = new Date().toISOString()
const PEAK = Date.parse('2026-12-28T02:00:00Z')
const OFF = Date.parse('2026-12-28T12:00:00Z')
const FLASH = 'deepseek-official/deepseek-flash'
const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
function ticket(id: string) {
  return { id, title: id, decisionId: 'd', channels: [], undelivered: [], createdAt: at, updatedAt: at,
    mandate: { strength: 'explicit' as const, policyVersion: 'v', basis: { via: 'listed' as const },
      actor: { source: 'feishu', id: 'ou_alice' }, scope: '' },
    origin: { triggerId: 'e0', triggerIds: ['e0'] }, assignments: [], inputs: [] }
}
const header = (seq: number, provider: string, model: string): UsageEvent =>
  ({ type: 'request/header', seq, data: { header: { config: { provider, model } } } })
const message = (time: number | undefined, seq: number, turn: number, step: number, usage: Record<string, number>,
  extra: Record<string, unknown> = {}): UsageEvent =>
  ({ type: 'assistant/message', seq, ...time !== undefined ? { time } : {}, data: { turn, step, usage, ...extra } })
const attempt = (time: number | undefined, seq: number, turn: number, step: number, usage: Record<string, number>): UsageEvent =>
  ({ type: 'assistant/attempt', seq, ...time !== undefined ? { time } : {}, data: { turn, step, stream: [{ type: 'chunk', time: 1,
    chunk: { type: 'usage', usage } }] } })
const retried = (seq: number, turn: number, step: number): UsageEvent =>
  ({ type: 'llm/retry-started', seq, data: { turn, step } })

let directory: string
let store: Store
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dsh-superagent-usage-'))
  store = new Store(join(directory, 'orchestrator.sqlite'))
})
afterEach(() => { store.close(); rmSync(directory, { recursive: true, force: true }) })

it('reads provider token buckets, requiring the input and output counters', () => {
  expect(bucketsOf({ inputTokens: 10, outputTokens: 5 })).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0,
    cacheWriteTokens: 0 })
  expect(bucketsOf({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 }))
    .toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 })
  expect(bucketsOf({ inputTokens: 10 })).toBeUndefined()
  expect(bucketsOf({ inputTokens: -1, outputTokens: 5 })).toBeUndefined()
  expect(bucketsOf(null)).toBeUndefined()
})

it('classifies usage events into DeepSeek peak/off-peak periods from their timestamps', () => {
  expect(usagePeriodOf({ time: PEAK })).toBe('peak')
  expect(usagePeriodOf({ time: OFF })).toBe('off_peak')
  expect(usagePeriodOf({})).toBe('off_peak')
  expect(usagePeriodOf({ time: Number.NaN })).toBe('off_peak')
})

it('folds usage by route and billing period, replacing a step bucket across periods, keeping failed attempts, and reading stream chunks', () => {
  const state: UsageState = { routes: {} }
  foldUsageEvent(state, header(1, 'deepseek-official', 'deepseek-flash'))
  expect(state.route).toBe(FLASH)
  foldUsageEvent(state, message(OFF, 2, 1, 1, { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, cacheWriteTokens: 5 }))
  expect(state.routes[FLASH]).toEqual({ off_peak: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, cacheWriteTokens: 5 },
    peak: zero })
  foldUsageEvent(state, message(PEAK, 3, 1, 1, { inputTokens: 110, outputTokens: 60, cacheReadTokens: 20, cacheWriteTokens: 5 }))
  expect(state.routes[FLASH]).toEqual({ off_peak: zero, peak: { inputTokens: 110, outputTokens: 60, cacheReadTokens: 20,
    cacheWriteTokens: 5 } })
  foldUsageEvent(state, message(PEAK, 4, 1, 4, { inputTokens: 5, outputTokens: 5 }))
  foldUsageEvent(state, message(PEAK, 5, 1, 4, { inputTokens: 6, outputTokens: 6 }))
  expect(state.routes[FLASH]!.peak).toEqual({ inputTokens: 116, outputTokens: 66, cacheReadTokens: 20, cacheWriteTokens: 5 })
  foldUsageEvent(state, attempt(PEAK, 6, 1, 2, { inputTokens: 10, outputTokens: 1 }))
  foldUsageEvent(state, retried(7, 1, 2))
  foldUsageEvent(state, attempt(PEAK, 8, 1, 2, { inputTokens: 20, outputTokens: 2 }))
  foldUsageEvent(state, retried(9, 1, 2))
  foldUsageEvent(state, message(OFF, 10, 1, 2, { inputTokens: 40, outputTokens: 4 }))
  expect(state.routes[FLASH]!.peak).toEqual({ inputTokens: 146, outputTokens: 69, cacheReadTokens: 20, cacheWriteTokens: 5 })
  expect(state.routes[FLASH]!.off_peak).toEqual({ inputTokens: 40, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 })
  foldUsageEvent(state, header(11, 'provider-b', 'model-b'))
  foldUsageEvent(state, attempt(PEAK, 12, 1, 3, { inputTokens: 7, outputTokens: 3 }))
  foldUsageEvent(state, message(PEAK, 13, 1, 3, { inputTokens: 7, outputTokens: 3 }))
  expect(state.routes['provider-b/model-b']).toEqual({ peak: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0,
    cacheWriteTokens: 0 }, off_peak: zero })
  foldUsageEvent(state, attempt(OFF, 14, 2, 1, { inputTokens: 3, outputTokens: 2 }))
  expect(state.routes['provider-b/model-b']!.off_peak).toEqual({ inputTokens: 3, outputTokens: 2, cacheReadTokens: 0,
    cacheWriteTokens: 0 })
  const unknown: UsageState = { routes: {} }
  foldUsageEvent(unknown, message(undefined, 1, 1, 1, { inputTokens: 1, outputTokens: 1 }))
  expect(unknown.routes.unknown).toEqual({ peak: zero, off_peak: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0,
    cacheWriteTokens: 0 } })
  const before = JSON.stringify(state)
  expect(foldUsageEvent(state, { type: 'user/message', seq: 15, data: {} })).toBe(false)
  expect(foldUsageEvent(state, { type: 'assistant/message', seq: 16, data: { turn: 2, step: 2 } })).toBe(false)
  expect(foldUsageEvent(state, { type: 'request/header', seq: 17, data: { header: { config: { provider: '', model: 'm' } } } }))
    .toBe(false)
  expect(JSON.stringify(state)).toBe(before)
})

it('prices off-peak and peak buckets per million tokens in CNY, falls back for missing peak rates, and reports unpriced routes', () => {
  const zeroTotal = { ...zero, totalTokens: 0 }
  const pricing = PricingConfigSchema.parse({ currency: '¥', rates: { 'provider-a/model-a': { input: 2, output: 8,
    cacheRead: 0.5, cacheWrite: 1, peakInput: 4, peakOutput: 16 } } })
  const price = pricing.rates['provider-a/model-a']!
  const buckets = { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 1_000_000 }
  expect(costOf(buckets, price)).toBe(2 + 4 + 1 + 1)
  expect(costOf(buckets, price, 'off_peak')).toBe(8)
  expect(costOf(buckets, price, 'peak')).toBe(4 + 8 + 1 + 1)
  const flat = { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 1 }
  expect(costOf(buckets, flat, 'peak')).toBe(8)
  const priced = pricedUsage({ 'provider-a/model-a': { peak: buckets, off_peak: buckets } }, pricing)
  expect(priced.cost).toBe(22)
  expect(priced.currency).toBe('¥')
  expect(priced.unpriced).toEqual([])
  expect(priced.tokens).toEqual({ inputTokens: 2_000_000, outputTokens: 1_000_000, cacheReadTokens: 4_000_000,
    cacheWriteTokens: 2_000_000, totalTokens: 9_000_000 })
  expect(priced.periods).toEqual({
    peak: { tokens: { ...buckets, totalTokens: 4_500_000 }, cost: 14 },
    off_peak: { tokens: { ...buckets, totalTokens: 4_500_000 }, cost: 8 },
  })
  expect(priced.routes).toEqual([{ route: 'provider-a/model-a', tokens: { inputTokens: 2_000_000, outputTokens: 1_000_000,
    cacheReadTokens: 4_000_000, cacheWriteTokens: 2_000_000, totalTokens: 9_000_000 }, cost: 22, periods: priced.periods }])
  const partial = pricedUsage({ 'provider-a/model-a': { peak: zero, off_peak: { inputTokens: 1_000_000, outputTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0 } }, 'provider-b/model-b': { peak: zero,
    off_peak: { inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } } }, pricing)
  expect(partial.cost).toBeUndefined()
  expect(partial.periods).toEqual({
    peak: { tokens: zeroTotal }, off_peak: { tokens: { inputTokens: 1_000_100, outputTokens: 0, cacheReadTokens: 0,
      cacheWriteTokens: 0, totalTokens: 1_000_100 } },
  })
  expect(partial.unpriced).toEqual(['provider-b/model-b'])
  expect(partial.routes).toEqual([
    { route: 'provider-a/model-a', tokens: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      totalTokens: 1_000_000 }, cost: 2, periods: { peak: { tokens: zeroTotal, cost: 0 }, off_peak: {
        tokens: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 1_000_000 }, cost: 2 } } },
    { route: 'provider-b/model-b', tokens: { inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      totalTokens: 100 }, periods: { peak: { tokens: zeroTotal }, off_peak: { tokens: { inputTokens: 100, outputTokens: 0,
        cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 100 } } } },
  ])
  expect(pricedUsage({}, pricing)).toEqual({ tokens: zeroTotal, cost: 0, currency: '¥', unpriced: [],
    periods: { peak: { tokens: zeroTotal, cost: 0 }, off_peak: { tokens: zeroTotal, cost: 0 } }, routes: [] })
})

it('prices the default DeepSeek Flash route with CNY off-peak and peak rates', () => {
  const pricing = PricingConfigSchema.parse({})
  expect(pricing.currency).toBe('¥')
  const flash = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 }
  const priced = pricedUsage({ [FLASH]: { peak: flash, off_peak: flash } }, pricing)
  expect(priced.periods.off_peak.cost).toBeCloseTo(1 + 4 + 0.02)
  expect(priced.periods.peak.cost).toBeCloseTo(2 + 8 + 0.04)
  expect(priced.cost).toBeCloseTo(15.06)
})

it('sums persisted Session records per Ticket across workers and prices them with the current CNY rates', () => {
  const pricing = PricingConfigSchema.parse({})
  store.set(KV.usage.session('w1', 'worker-t1'), { version: 2, ticketId: 't1', lastSeq: 3, routes: { [FLASH]: {
    off_peak: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 3000, cacheWriteTokens: 0 },
    peak: { inputTokens: 100, outputTokens: 100, cacheReadTokens: 500, cacheWriteTokens: 0 } } } })
  store.set(KV.usage.session('w2', 'worker-t1'), { version: 2, ticketId: 't1', lastSeq: 1, routes: { [FLASH]: {
    off_peak: { inputTokens: 500, outputTokens: 100, cacheReadTokens: 1000, cacheWriteTokens: 0 }, peak: zero } } })
  store.set(KV.usage.session('w1', 'worker-t2'), { ticketId: 't2', lastSeq: 1,
    routes: { [FLASH]: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 } } } as never)
  store.set(KV.usage.session('w2', 'worker-t3'), { version: 2, ticketId: 't3', lastSeq: 1,
    routes: { 'provider-x/model-x': { off_peak: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
      peak: zero } } })
  const usage = ticketUsage(store, pricing)
  const first = usage.get('t1')!
  expect(first.tokens).toEqual({ inputTokens: 1600, outputTokens: 400, cacheReadTokens: 4500, cacheWriteTokens: 0,
    totalTokens: 6500 })
  expect(first.periods.off_peak.tokens.totalTokens).toBe(5800)
  expect(first.periods.off_peak.cost).toBeCloseTo((1500 * 1 + 300 * 4 + 4000 * 0.02) / 1_000_000)
  expect(first.periods.peak.tokens.totalTokens).toBe(700)
  expect(first.periods.peak.cost).toBeCloseTo((100 * 2 + 100 * 8 + 500 * 0.04) / 1_000_000)
  expect(first.cost).toBeCloseTo((1500 + 1200 + 80 + 200 + 800 + 20) / 1_000_000)
  expect(first.currency).toBe('¥')
  expect(first.routes.map(route => route.route)).toEqual([FLASH])
  const legacy = usage.get('t2')!
  expect(legacy.tokens.totalTokens).toBe(150)
  expect(legacy.periods.off_peak.tokens.totalTokens).toBe(150)
  expect(legacy.periods.peak.tokens.totalTokens).toBe(0)
  expect(legacy.cost).toBeCloseTo((100 * 1 + 50 * 4) / 1_000_000)
  expect(usage.get('t3')!.cost).toBeUndefined()
  expect(usage.get('t3')!.unpriced).toEqual(['provider-x/model-x'])
})

it('seeds and observes a Session record with periods, ignores restored duplicates, and replaces totals on restart', async () => {
  const errors: unknown[] = []
  const tracker = new UsageTracker({ store, workerId: 'w1', report: error => { errors.push(error) } })
  const events: UsageEvent[] = [header(1, 'deepseek-official', 'deepseek-flash'),
    message(OFF, 2, 1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 })]
  await tracker.seed('t1', 'worker-t1', events)
  const key = KV.usage.session('w1', 'worker-t1')
  expect(store.get(key)).toMatchObject({ version: 2, ticketId: 't1', lastSeq: 2, route: FLASH })
  expect(store.get(key)?.routes[FLASH]).toEqual({ off_peak: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30,
    cacheWriteTokens: 0 }, peak: zero })
  tracker.observe('t1', 'worker-t1', message(OFF, 2, 1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30,
    cacheWriteTokens: 0 }))
  tracker.observe('t1', 'worker-t1', message(PEAK, 3, 1, 2, { inputTokens: 50, outputTokens: 10, cacheReadTokens: 60,
    cacheWriteTokens: 0 }))
  expect(store.get(key)?.routes[FLASH]).toEqual({
    off_peak: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 },
    peak: { inputTokens: 50, outputTokens: 10, cacheReadTokens: 60, cacheWriteTokens: 0 } })
  expect(store.get(key)?.lastSeq).toBe(3)
  await tracker.seed('t1', 'worker-t1', events)
  expect(store.get(key)?.routes[FLASH]).toEqual({ off_peak: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30,
    cacheWriteTokens: 0 }, peak: zero })
  expect(errors).toEqual([])
})

it('backfills Sessions without a current record, upgrades legacy records, follows subagent parents, and keeps v2 records', async () => {
  store.tickets.save(ticket('t1'))
  store.tickets.save(ticket('t2'))
  store.tickets.save(ticket('t3'))
  const read = vi.fn(async (id: string) => ({ events: id === 'sub-1'
    ? [header(1, 'deepseek-official', 'deepseek-flash'), message(PEAK, 2, 1, 1, { inputTokens: 40, outputTokens: 5 })]
    : id === 'worker-t2'
      ? [header(1, 'deepseek-official', 'deepseek-flash'), message(OFF, 2, 1, 1, { inputTokens: 7, outputTokens: 3 })]
      : [header(1, 'deepseek-official', 'deepseek-flash'), message(OFF, 2, 1, 1, { inputTokens: 10, outputTokens: 2 })] }))
  const list = vi.fn(async () => [
    { header: { id: 'worker-t1' } }, { header: { id: 'sub-1', parentSession: 'worker-t1' } },
    { header: { id: 'worker-t2' } }, { header: { id: 'worker-t3' } }, { header: { id: 'worker-gone' } },
    { header: { id: 'orchestrator-1' } },
  ])
  store.set(KV.usage.session('w1', 'worker-t2'), { ticketId: 't2', lastSeq: 9, routes: { [FLASH]: { inputTokens: 1,
    outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } } } as never)
  store.set(KV.usage.session('w1', 'worker-t3'), { version: 2, ticketId: 't3', lastSeq: 9,
    routes: { [FLASH]: { off_peak: { inputTokens: 5, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, peak: zero } } })
  const tracker = new UsageTracker({ store, workerId: 'w1',
    context: { sessionQuery: { listSessions: list, readSession: read } } as never })
  await tracker.backfill()
  expect(read.mock.calls.map(([id]) => id).sort()).toEqual(['sub-1', 'worker-t1', 'worker-t2'])
  expect(store.get(KV.usage.session('w1', 'worker-t1'))?.routes).toEqual({ [FLASH]: {
    off_peak: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }, peak: zero } })
  expect(store.get(KV.usage.session('w1', 'sub-1'))?.routes).toEqual({ [FLASH]: {
    off_peak: zero, peak: { inputTokens: 40, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } } })
  expect(store.get(KV.usage.session('w1', 'worker-t2'))?.routes).toEqual({ [FLASH]: {
    off_peak: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 }, peak: zero } })
  const usage = ticketUsage(store, PricingConfigSchema.parse({}))
  expect(usage.get('t1')?.tokens.totalTokens).toBe(57)
  expect(usage.get('t1')?.periods.peak.tokens.totalTokens).toBe(45)
  expect(usage.get('t1')?.periods.off_peak.tokens.totalTokens).toBe(12)
  expect(usage.get('t2')?.tokens.totalTokens).toBe(10)
  expect(usage.get('t3')?.tokens.totalTokens).toBe(5)
  const failing = new UsageTracker({ store, workerId: 'w2', report: () => undefined,
    context: { sessionQuery: { listSessions: async () => [{ header: { id: 'worker-t1' } }],
      readSession: async () => { throw new Error('read failed') } } } as never })
  await expect(failing.backfill()).resolves.toBeUndefined()
  await expect(new UsageTracker({ store, workerId: 'w3', context: undefined }).backfill()).resolves.toBeUndefined()
})

it('sums several Ticket usage views by period and route and keeps unpriced routes visible', () => {
  const pricing = PricingConfigSchema.parse({})
  const zeroTotal = { ...zero, totalTokens: 0 }
  const first = pricedUsage({ [FLASH]: { off_peak: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0 }, peak: zero } }, pricing)
  const second = pricedUsage({ [FLASH]: { peak: { inputTokens: 0, outputTokens: 500_000, cacheReadTokens: 1_000_000,
    cacheWriteTokens: 0 }, off_peak: zero } }, pricing)
  const total = sumUsage([first, second], pricing)
  expect(total.tokens).toEqual({ inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 1_000_000,
    cacheWriteTokens: 0, totalTokens: 2_500_000 })
  expect(total.periods.off_peak.cost).toBeCloseTo(1)
  expect(total.periods.peak.cost).toBeCloseTo(0.5 * 8 + 0.04)
  expect(total.cost).toBeCloseTo(1 + 4 + 0.04)
  expect(total.currency).toBe('¥')
  expect(total.routes.map(route => route.route)).toEqual([FLASH])
  expect(total.routes[0]!.tokens).toEqual(total.tokens)
  const unpriced = pricedUsage({ 'provider-x/model-x': { off_peak: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0,
    cacheWriteTokens: 0 }, peak: zero } }, pricing)
  const mixed = sumUsage([first, unpriced], pricing)
  expect(mixed.cost).toBeUndefined()
  expect(mixed.unpriced).toEqual(['provider-x/model-x'])
  expect(mixed.tokens.totalTokens).toBe(1_000_015)
  expect(sumUsage([], pricing)).toEqual({ tokens: zeroTotal, cost: 0, currency: '¥', unpriced: [],
    periods: { peak: { tokens: zeroTotal, cost: 0 }, off_peak: { tokens: zeroTotal, cost: 0 } }, routes: [] })
})

it('leaves Sessions already tracked by the live worker to live events when backfilling', async () => {
  store.tickets.save(ticket('t1'))
  const read = vi.fn(async () => ({ events: [header(1, 'deepseek-official', 'deepseek-flash'),
    message(OFF, 2, 1, 1, { inputTokens: 1000, outputTokens: 1000 })] }))
  const tracker = new UsageTracker({ store, workerId: 'w1',
    context: { sessionQuery: { listSessions: async () => [{ header: { id: 'worker-t1' } }], readSession: read } } as never })
  tracker.observe('t1', 'worker-t1', header(1, 'deepseek-official', 'deepseek-flash'))
  tracker.observe('t1', 'worker-t1', message(PEAK, 5, 1, 1, { inputTokens: 9, outputTokens: 1 }))
  await tracker.backfill()
  expect(read).not.toHaveBeenCalled()
  expect(store.get(KV.usage.session('w1', 'worker-t1'))?.routes[FLASH]?.peak).toEqual({ inputTokens: 9, outputTokens: 1,
    cacheReadTokens: 0, cacheWriteTokens: 0 })
})

it('tracks the main Session separately from Tickets, prices its peak and off-peak usage, and ignores replayed events', async () => {
  const pricing = PricingConfigSchema.parse({})
  const tracker = new UsageTracker({ store, workerId: '', masterId: 'orchestrator-1' })
  const events: UsageEvent[] = [header(1, 'deepseek-official', 'deepseek-flash'),
    message(OFF, 2, 1, 1, { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })]
  await tracker.seedMain('orchestrator-1', events)
  const key = KV.usage.main('local', 'orchestrator-1')
  expect(store.get(key)).toMatchObject({ version: 2, lastSeq: 2, route: FLASH })
  expect(store.get(key)).not.toHaveProperty('ticketId')
  tracker.observeMain('orchestrator-1', message(OFF, 2, 1, 1, { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0 }))
  tracker.observeMain('orchestrator-1', message(PEAK, 3, 1, 2, { inputTokens: 0, outputTokens: 1_000_000 }))
  expect(store.get(key)?.lastSeq).toBe(3)
  expect(ticketUsage(store, pricing).size).toBe(0)
  const main = mainUsage(store, pricing)
  expect(main.tokens).toEqual({ inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0,
    totalTokens: 2_000_000 })
  expect(main.periods.off_peak.tokens.totalTokens).toBe(1_000_000)
  expect(main.periods.off_peak.cost).toBeCloseTo(1)
  expect(main.periods.peak.tokens.totalTokens).toBe(1_000_000)
  expect(main.periods.peak.cost).toBeCloseTo(8)
  expect(main.cost).toBeCloseTo(9)
  expect(main.currency).toBe('¥')
  expect(main.routes.map(route => route.route)).toEqual([FLASH])
  expect(mainUsage(store, PricingConfigSchema.parse({ currency: '¥', rates: {} })).cost).toBeUndefined()
})

it('backfills only the requested Session kinds, seeds the main Session from local history, and skips tracked or current records', async () => {
  store.tickets.save(ticket('t1'))
  const read = vi.fn(async (id: string) => ({ events: id === 'orchestrator-1'
    ? [header(1, 'deepseek-official', 'deepseek-flash'), message(OFF, 2, 1, 1, { inputTokens: 40, outputTokens: 5 })]
    : [header(1, 'deepseek-official', 'deepseek-flash'), message(PEAK, 2, 1, 1, { inputTokens: 7, outputTokens: 3 })] }))
  const list = vi.fn(async () => [{ header: { id: 'orchestrator-1' } }, { header: { id: 'worker-t1' } }])
  const context = { sessionQuery: { listSessions: list, readSession: read } } as never
  const tracker = new UsageTracker({ store, workerId: '', masterId: 'orchestrator-1', context })
  await tracker.backfill()
  expect(read.mock.calls.map(([id]) => id)).toEqual(['worker-t1'])
  expect(store.get(KV.usage.main('local', 'orchestrator-1'))).toBeUndefined()
  expect(store.get(KV.usage.session('local', 'worker-t1'))?.routes[FLASH]).toEqual({ off_peak: zero, peak: {
    inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 } })
  read.mockClear()
  await tracker.backfill({ tickets: false, main: true })
  expect(read.mock.calls.map(([id]) => id)).toEqual(['orchestrator-1'])
  expect(store.get(KV.usage.main('local', 'orchestrator-1'))?.routes[FLASH]).toEqual({ off_peak: {
    inputTokens: 40, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, peak: zero })
  expect(store.get(KV.usage.main('local', 'orchestrator-1'))?.routes).toEqual({ [FLASH]: { off_peak: {
    inputTokens: 40, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, peak: zero } })
  read.mockClear()
  await tracker.backfill({ tickets: false, main: true })
  expect(read).not.toHaveBeenCalled()
  const live = new UsageTracker({ store, workerId: '', masterId: 'orchestrator-1', context })
  live.observeMain('orchestrator-1', header(1, 'deepseek-official', 'deepseek-flash'))
  await live.backfill({ tickets: false, main: true })
  expect(read).not.toHaveBeenCalled()
  expect(store.get(KV.usage.session('local', 'orchestrator-1'))).toBeUndefined()
})
