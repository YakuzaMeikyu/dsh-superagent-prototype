import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Store } from '../src/app/store.ts'
import { UsageTracker, bucketsOf, costOf, foldUsageEvent, pricedUsage, sumUsage, ticketUsage, type UsageEvent,
  type UsageState } from '../src/app/usage.ts'
import { KV } from '../src/kv.ts'
import { PricingConfigSchema } from '../src/policy.ts'

const at = new Date().toISOString()
function ticket(id: string) {
  return { id, title: id, decisionId: 'd', channels: [], undelivered: [], createdAt: at, updatedAt: at,
    mandate: { strength: 'explicit' as const, policyVersion: 'v', basis: { via: 'listed' as const },
      actor: { source: 'feishu', id: 'ou_alice' }, scope: '' },
    origin: { triggerId: 'e0', triggerIds: ['e0'] }, assignments: [], inputs: [] }
}
const header = (seq: number, provider: string, model: string): UsageEvent =>
  ({ type: 'request/header', seq, data: { header: { config: { provider, model } } } })
const message = (seq: number, turn: number, step: number, usage: Record<string, number>): UsageEvent =>
  ({ type: 'assistant/message', seq, data: { turn, step, usage } })
const attempt = (seq: number, turn: number, step: number, usage: Record<string, number>): UsageEvent =>
  ({ type: 'assistant/attempt', seq, data: { turn, step, stream: [{ type: 'chunk', time: 1,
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

it('folds usage by route, replaces a retried step bucket, keeps failed-attempt usage, and reads stream usage chunks', () => {
  const state: UsageState = { routes: {} }
  foldUsageEvent(state, header(1, 'deepseek-official', 'deepseek-flash'))
  expect(state.route).toBe('deepseek-official/deepseek-flash')
  foldUsageEvent(state, message(2, 1, 1, { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, cacheWriteTokens: 5 }))
  // The same turn and step settled again replaces its bucket instead of adding to it.
  foldUsageEvent(state, message(3, 1, 1, { inputTokens: 110, outputTokens: 60, cacheReadTokens: 20, cacheWriteTokens: 5 }))
  expect(state.routes['deepseek-official/deepseek-flash']).toEqual({ inputTokens: 110, outputTokens: 60, cacheReadTokens: 20,
    cacheWriteTokens: 5 })
  // A failed attempt keeps its consumed tokens once a retry starts, and the retried attempt is added.
  foldUsageEvent(state, attempt(4, 1, 2, { inputTokens: 10, outputTokens: 1 }))
  foldUsageEvent(state, retried(5, 1, 2))
  foldUsageEvent(state, attempt(6, 1, 2, { inputTokens: 20, outputTokens: 2 }))
  foldUsageEvent(state, retried(7, 1, 2))
  foldUsageEvent(state, message(8, 1, 2, { inputTokens: 40, outputTokens: 4 }))
  expect(state.routes['deepseek-official/deepseek-flash']).toEqual({ inputTokens: 180, outputTokens: 67, cacheReadTokens: 20,
    cacheWriteTokens: 5 })
  // A route change attributes later usage to the new provider/model.
  foldUsageEvent(state, header(9, 'provider-b', 'model-b'))
  foldUsageEvent(state, attempt(10, 1, 3, { inputTokens: 7, outputTokens: 3 }))
  foldUsageEvent(state, message(11, 1, 3, { inputTokens: 7, outputTokens: 3 }))
  expect(state.routes['provider-b/model-b']).toEqual({ inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 })
  // Usage without a route is attributed to `unknown`; unrelated and malformed events change nothing.
  const unknown: UsageState = { routes: {} }
  foldUsageEvent(unknown, message(1, 1, 1, { inputTokens: 1, outputTokens: 1 }))
  expect(unknown.routes.unknown).toEqual({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })
  const before = JSON.stringify(state)
  expect(foldUsageEvent(state, { type: 'user/message', seq: 11, data: {} })).toBe(false)
  expect(foldUsageEvent(state, { type: 'assistant/message', seq: 12, data: { turn: 2, step: 1 } })).toBe(false)
  expect(foldUsageEvent(state, { type: 'request/header', seq: 13, data: { header: { config: { provider: '', model: 'm' } } } }))
    .toBe(false)
  expect(JSON.stringify(state)).toBe(before)
})

it('prices buckets per million tokens and reports routes without a configured rate', () => {
  const pricing = PricingConfigSchema.parse({ currency: '¥', rates: { 'provider-a/model-a': { input: 2, output: 8,
    cacheRead: 0.5, cacheWrite: 1 } } })
  const buckets = { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 1_000_000 }
  expect(costOf(buckets, pricing.rates['provider-a/model-a']!)).toBe(2 + 4 + 1 + 1)
  const priced = pricedUsage({ 'provider-a/model-a': buckets }, pricing)
  expect(priced.cost).toBe(8)
  expect(priced.currency).toBe('¥')
  expect(priced.unpriced).toEqual([])
  expect(priced.tokens).toEqual({ ...buckets, totalTokens: 4_500_000 })
  expect(priced.routes).toEqual([{ route: 'provider-a/model-a', tokens: { ...buckets, totalTokens: 4_500_000 }, cost: 8 }])
  const partial = pricedUsage({ 'provider-a/model-a': { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0 }, 'provider-b/model-b': { inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }, pricing)
  expect(partial.cost).toBeUndefined()
  expect(partial.unpriced).toEqual(['provider-b/model-b'])
  expect(partial.routes).toEqual([{ route: 'provider-a/model-a', tokens: { inputTokens: 1_000_000, outputTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 1_000_000 }, cost: 2 },
  { route: 'provider-b/model-b', tokens: { inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    totalTokens: 100 } }])
  expect(pricedUsage({}, pricing)).toEqual({ tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    totalTokens: 0 }, cost: 0, currency: '¥', unpriced: [], routes: [] })
})

it('sums persisted Session records per Ticket across workers and prices them with the current rates', () => {
  const pricing = PricingConfigSchema.parse({})
  store.set(KV.usage.session('w1', 'worker-t1'), { ticketId: 't1', lastSeq: 3, routes: {
    'deepseek-official/deepseek-flash': { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 3000, cacheWriteTokens: 0 } } })
  store.set(KV.usage.session('w2', 'worker-t1'), { ticketId: 't1', lastSeq: 1, routes: {
    'deepseek-official/deepseek-flash': { inputTokens: 500, outputTokens: 100, cacheReadTokens: 1000, cacheWriteTokens: 0 } } })
  store.set(KV.usage.session('w2', 'worker-t2'), { ticketId: 't2', lastSeq: 1, routes: {
    'provider-x/model-x': { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } } })
  const usage = ticketUsage(store, pricing)
  const first = usage.get('t1')!
  expect(first.tokens).toEqual({ inputTokens: 1500, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 0,
    totalTokens: 5800 })
  expect(first.cost).toBeCloseTo((1500 * 0.3 + 300 * 1.2 + 4000 * 0.006) / 1_000_000)
  expect(first.routes.map(route => route.route)).toEqual(['deepseek-official/deepseek-flash'])
  expect(usage.get('t2')!.cost).toBeUndefined()
  expect(usage.get('t2')!.unpriced).toEqual(['provider-x/model-x'])
})

it('seeds and observes a Session record, ignores restored duplicates, and replaces totals on restart', async () => {
  const errors: unknown[] = []
  const tracker = new UsageTracker({ store, workerId: 'w1', report: error => { errors.push(error) } })
  const events: UsageEvent[] = [header(1, 'deepseek-official', 'deepseek-flash'),
    message(2, 1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 })]
  await tracker.seed('t1', 'worker-t1', events)
  const key = KV.usage.session('w1', 'worker-t1')
  expect(store.get(key)).toMatchObject({ ticketId: 't1', lastSeq: 2, route: 'deepseek-official/deepseek-flash' })
  tracker.observe('t1', 'worker-t1', message(2, 1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30,
    cacheWriteTokens: 0 }))
  tracker.observe('t1', 'worker-t1', message(3, 1, 2, { inputTokens: 50, outputTokens: 10, cacheReadTokens: 60,
    cacheWriteTokens: 0 }))
  expect(store.get(key)?.routes['deepseek-official/deepseek-flash']).toEqual({ inputTokens: 150, outputTokens: 30,
    cacheReadTokens: 90, cacheWriteTokens: 0 })
  expect(store.get(key)?.lastSeq).toBe(3)
  await tracker.seed('t1', 'worker-t1', events)
  expect(store.get(key)?.routes['deepseek-official/deepseek-flash']).toEqual({ inputTokens: 100, outputTokens: 20,
    cacheReadTokens: 30, cacheWriteTokens: 0 })
  expect(errors).toEqual([])
})

it('backfills recorded work only for Sessions without a record, following subagent parents to their Ticket', async () => {
  store.tickets.save(ticket('t1'))
  store.tickets.save(ticket('t2'))
  const read = vi.fn(async (id: string) => ({ events: id === 'sub-1'
    ? [header(1, 'deepseek-official', 'deepseek-flash'), message(2, 1, 1, { inputTokens: 40, outputTokens: 5 })]
    : [header(1, 'deepseek-official', 'deepseek-flash'), message(2, 1, 1, { inputTokens: 10, outputTokens: 2 })] }))
  const list = vi.fn(async () => [
    { header: { id: 'worker-t1' } }, { header: { id: 'sub-1', parentSession: 'worker-t1' } },
    { header: { id: 'worker-t2' } }, { header: { id: 'worker-gone' } }, { header: { id: 'orchestrator-1' } },
  ])
  store.set(KV.usage.session('w1', 'worker-t2'), { ticketId: 't2', lastSeq: 9, routes: {} })
  const tracker = new UsageTracker({ store, workerId: 'w1',
    context: { sessionQuery: { listSessions: list, readSession: read } } as never })
  await tracker.backfill()
  expect(read.mock.calls.map(([id]) => id).sort()).toEqual(['sub-1', 'worker-t1'])
  expect(store.get(KV.usage.session('w1', 'worker-t1'))?.routes).toEqual({ 'deepseek-official/deepseek-flash': {
    inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } })
  expect(store.get(KV.usage.session('w1', 'sub-1'))?.routes).toEqual({ 'deepseek-official/deepseek-flash': {
    inputTokens: 40, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } })
  const usage = ticketUsage(store, PricingConfigSchema.parse({}))
  expect(usage.get('t1')?.tokens.totalTokens).toBe(57)
  expect(usage.get('t2')).toBeUndefined()
  // A failing Session read is reported without stopping the remaining backfill.
  const failing = new UsageTracker({ store, workerId: 'w2', report: () => undefined,
    context: { sessionQuery: { listSessions: async () => [{ header: { id: 'worker-t1' } }],
      readSession: async () => { throw new Error('read failed') } } } as never })
  await expect(failing.backfill()).resolves.toBeUndefined()
  await expect(new UsageTracker({ store, workerId: 'w3', context: undefined }).backfill()).resolves.toBeUndefined()
})

it('sums several Ticket usage views into a total and keeps unpriced routes visible', () => {
  const pricing = PricingConfigSchema.parse({})
  const flash = 'deepseek-official/deepseek-flash'
  const first = pricedUsage({ [flash]: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }, pricing)
  const second = pricedUsage({ [flash]: { inputTokens: 0, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 0 } }, pricing)
  const total = sumUsage([first, second], pricing)
  expect(total.tokens).toEqual({ inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 0,
    totalTokens: 3_500_000 })
  expect(total.cost).toBeCloseTo((1_000_000 * 0.3 + 500_000 * 1.2 + 2_000_000 * 0.006) / 1_000_000)
  expect(total.currency).toBe('$')
  expect(total.routes.map(route => route.route)).toEqual([flash])
  const unpriced = pricedUsage({ 'provider-x/model-x': { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0,
    cacheWriteTokens: 0 } }, pricing)
  const mixed = sumUsage([first, unpriced], pricing)
  expect(mixed.cost).toBeUndefined()
  expect(mixed.unpriced).toEqual(['provider-x/model-x'])
  expect(mixed.tokens.totalTokens).toBe(1_000_015)
  expect(sumUsage([], pricing)).toEqual({ tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    totalTokens: 0 }, cost: 0, currency: '$', unpriced: [], routes: [] })
})
