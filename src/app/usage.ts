/** Ticket token usage: per-Session folds of provider-reported usage, shared-Store persistence, and price computation. */
import type { Context } from '@deepseek-ai/cordis'
import { lastAssistantStreamChunk, type AssistantStreamRecord } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { pricePeriodAt, type PricePeriod } from '../deepseek-pricing.ts'
import { KV } from '../kv.ts'
import type { PricingConfig, TokenPrice } from '../policy.ts'
import type { Store } from './store.ts'

/** Minimal durable Session event shape the usage fold reads; keeps the fold independent of the full Session type. */
export interface UsageEvent { readonly type: string; readonly seq?: number; readonly time?: number; readonly data?: unknown }
/** Provider-reported token buckets, with cache input separate from uncached input. */
export interface TokenBuckets { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
/** Token buckets split by DeepSeek billing period. */
export interface PeriodBuckets { peak: TokenBuckets; off_peak: TokenBuckets }
/** One Session's fold state: the current model route, the latest counted step bucket, and totals by route and billing period. */
export interface UsageState {
  route?: string
  last?: { turn: number; step: number; route: string; period: PricePeriod; buckets: TokenBuckets }
  routes: Record<string, PeriodBuckets>
}
/** Persisted usage of one local Session of one worker process, attributed to its Ticket. */
export interface SessionUsageRecord extends UsageState {
  version: 2
  ticketId: string
  lastSeq: number
}
/** Usage recorded before billing periods were tracked; priced as off-peak until its worker re-seeds the Session. */
interface LegacyUsageRecord { version?: undefined; ticketId: string; lastSeq?: number; routes: Record<string, TokenBuckets> }
/** Priced token totals of one billing period. */
export interface UsagePeriodView { tokens: TokenBuckets & { totalTokens: number }; cost?: number }
/** Aggregated token and cost view of one Ticket, split by billing period and model route. */
export interface TicketUsageView {
  tokens: TokenBuckets & { totalTokens: number }
  cost?: number
  currency: string
  unpriced: string[]
  periods: Record<PricePeriod, UsagePeriodView>
  routes: { route: string; tokens: TokenBuckets & { totalTokens: number }; cost?: number;
    periods: Record<PricePeriod, UsagePeriodView> }[]
}
const zeroBuckets = (): TokenBuckets => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
const zeroPeriods = (): PeriodBuckets => ({ peak: zeroBuckets(), off_peak: zeroBuckets() })
const totalTokensOf = (buckets: TokenBuckets): number =>
  buckets.inputTokens + buckets.outputTokens + buckets.cacheReadTokens + buckets.cacheWriteTokens
const withTotal = (buckets: TokenBuckets): TokenBuckets & { totalTokens: number } => ({ ...buckets, totalTokens: totalTokensOf(buckets) })
const addBuckets = (left: TokenBuckets, right: TokenBuckets): TokenBuckets => ({
  inputTokens: left.inputTokens + right.inputTokens, outputTokens: left.outputTokens + right.outputTokens,
  cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens, cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
})
const subtractBuckets = (left: TokenBuckets, right: TokenBuckets): TokenBuckets => ({
  inputTokens: Math.max(0, left.inputTokens - right.inputTokens), outputTokens: Math.max(0, left.outputTokens - right.outputTokens),
  cacheReadTokens: Math.max(0, left.cacheReadTokens - right.cacheReadTokens), cacheWriteTokens: Math.max(0, left.cacheWriteTokens - right.cacheWriteTokens),
})
const addPeriods = (left: PeriodBuckets, right: PeriodBuckets): PeriodBuckets => ({
  peak: addBuckets(left.peak, right.peak), off_peak: addBuckets(left.off_peak, right.off_peak),
})
const sameBuckets = (left: TokenBuckets, right: TokenBuckets): boolean => left.inputTokens === right.inputTokens
  && left.outputTokens === right.outputTokens && left.cacheReadTokens === right.cacheReadTokens && left.cacheWriteTokens === right.cacheWriteTokens
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
/** Combine a provider/model pair into the route key used by pricing and display. */
export const routeKey = (provider: string, model: string): string => `${provider}/${model}`
/** Extract token buckets from a provider usage record, or undefined when the required counters are missing. */
export function bucketsOf(usage: unknown): TokenBuckets | undefined {
  const value = record(usage)
  if (!value) return undefined
  const inputTokens = count(value.inputTokens), outputTokens = count(value.outputTokens)
  if (inputTokens === undefined || outputTokens === undefined) return undefined
  return { inputTokens, outputTokens, cacheReadTokens: count(value.cacheReadTokens) ?? 0, cacheWriteTokens: count(value.cacheWriteTokens) ?? 0 }
}
/** Normalize a stored route value: period buckets in the current shape, or legacy flat buckets priced as off-peak. */
function periodsOf(value: unknown): PeriodBuckets {
  const stored = record(value)
  if (!stored) return zeroPeriods()
  if ('peak' in stored || 'off_peak' in stored) {
    return { peak: bucketsOf(stored.peak) ?? zeroBuckets(), off_peak: bucketsOf(stored.off_peak) ?? zeroBuckets() }
  }
  return { peak: zeroBuckets(), off_peak: bucketsOf(stored) ?? zeroBuckets() }
}
/** Usage carried by a settlement: the message's own usage, else the last usage chunk embedded in its stream. */
function usageSample(data: Record<string, unknown>, type: string): TokenBuckets | undefined {
  const direct = bucketsOf(data.usage)
  if (direct) return direct
  if (type !== 'assistant/message' && type !== 'assistant/attempt') return undefined
  const stream = data.stream
  if (!Array.isArray(stream)) return undefined
  const chunk = lastAssistantStreamChunk(stream as AssistantStreamRecord[], 'usage')
  return chunk ? bucketsOf(chunk.usage) : undefined
}
/** Billing period of one Session event from its durable timestamp; events without a timestamp price as off-peak. */
export const usagePeriodOf = (event: Pick<UsageEvent, 'time'>): PricePeriod =>
  typeof event.time === 'number' && Number.isFinite(event.time) ? pricePeriodAt(event.time) : 'off_peak'
/**
 * Fold one durable Session event into `state`; mirrors DeepSeek Harness's token-usage projection, including retried
 * attempts replacing an earlier bucket of the same turn and step, while attributing each bucket to its requested route
 * and DeepSeek peak/off-peak billing period.
 * @returns Whether the persisted fold state changed (route under use, latest bucket, or route totals).
 */
export function foldUsageEvent(state: UsageState, event: UsageEvent): boolean {
  const data = record(event.data)
  if (!data) return false
  if (event.type === 'request/header') {
    const header = record(data.header), config = record(header?.config)
    const provider = config?.provider, model = config?.model
    if (typeof provider !== 'string' || typeof model !== 'string' || !provider || !model) return false
    const next = routeKey(provider, model)
    if (state.route === next) return false
    state.route = next
    return true
  }
  if (event.type === 'llm/retry-started') {
    if (!state.last || state.last.turn !== data.turn || state.last.step !== data.step) return false
    delete state.last
    return true
  }
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return false
  const buckets = usageSample(data, event.type)
  if (!buckets) return false
  const turn = count(data.turn), step = count(data.step)
  if (turn === undefined || step === undefined) return false
  const route = state.route ?? 'unknown'
  const period = usagePeriodOf(event)
  const previous = state.last && state.last.turn === turn && state.last.step === step ? state.last : undefined
  if (previous && sameBuckets(previous.buckets, buckets) && previous.route === route && previous.period === period) return false
  if (previous) {
    const prior = state.routes[previous.route] ?? (state.routes[previous.route] = zeroPeriods())
    prior[previous.period] = subtractBuckets(prior[previous.period], previous.buckets)
  }
  const target = state.routes[route] ?? (state.routes[route] = zeroPeriods())
  target[period] = addBuckets(target[period], buckets)
  state.last = { turn, step, route, period, buckets }
  return true
}
const stateFromEvents = (events: readonly UsageEvent[]): UsageState => {
  const state: UsageState = { routes: {} }
  for (const event of events) foldUsageEvent(state, event)
  return state
}
const effectivePrice = (price: TokenPrice, period: PricePeriod) => period === 'peak'
  ? { input: price.peakInput ?? price.input, output: price.peakOutput ?? price.output,
    cacheRead: price.peakCacheRead ?? price.cacheRead, cacheWrite: price.peakCacheWrite ?? price.cacheWrite }
  : { input: price.input, output: price.output, cacheRead: price.cacheRead, cacheWrite: price.cacheWrite }
/** Compute the cost of one bucket under one route's price per million tokens for one billing period. */
export function costOf(buckets: TokenBuckets, price: TokenPrice, period: PricePeriod = 'off_peak'): number {
  const effective = effectivePrice(price, period)
  return (buckets.inputTokens * effective.input + buckets.outputTokens * effective.output
    + buckets.cacheReadTokens * effective.cacheRead + buckets.cacheWriteTokens * effective.cacheWrite) / 1_000_000
}
/** Combine all token records of one Session usage contribution into a priced view split by period and route. */
export function pricedUsage(routes: Record<string, PeriodBuckets>, pricing: PricingConfig): TicketUsageView {
  const totals = zeroBuckets()
  const totalPeriods = zeroPeriods()
  const entries: TicketUsageView['routes'] = []
  const unpriced: string[] = []
  let cost = 0, peakCost = 0, offPeakCost = 0
  for (const [route, rawBuckets] of Object.entries(routes).sort(([a], [b]) => a.localeCompare(b))) {
    const buckets = { peak: rawBuckets.peak ?? zeroBuckets(), off_peak: rawBuckets.off_peak ?? zeroBuckets() }
    const combined = addBuckets(buckets.peak, buckets.off_peak)
    Object.assign(totals, addBuckets(totals, combined))
    totalPeriods.peak = addBuckets(totalPeriods.peak, buckets.peak)
    totalPeriods.off_peak = addBuckets(totalPeriods.off_peak, buckets.off_peak)
    if (totalTokensOf(combined) <= 0) continue
    const price = pricing.rates[route]
    const routePeakCost = price ? costOf(buckets.peak, price, 'peak') : undefined
    const routeOffPeakCost = price ? costOf(buckets.off_peak, price, 'off_peak') : undefined
    const routeCost = routePeakCost !== undefined && routeOffPeakCost !== undefined ? routePeakCost + routeOffPeakCost : undefined
    if (routeCost === undefined) unpriced.push(route)
    else { cost += routeCost; peakCost += routePeakCost!; offPeakCost += routeOffPeakCost! }
    entries.push({ route, tokens: withTotal(combined), ...routeCost !== undefined ? { cost: routeCost } : {},
      periods: {
        peak: { tokens: withTotal(buckets.peak), ...routePeakCost !== undefined ? { cost: routePeakCost } : {} },
        off_peak: { tokens: withTotal(buckets.off_peak), ...routeOffPeakCost !== undefined ? { cost: routeOffPeakCost } : {} },
      } })
  }
  const totalTokens = totalTokensOf(totals), priced = unpriced.length === 0
  return { tokens: withTotal(totals), ...priced ? { cost: totalTokens > 0 ? cost : 0 } : {}, currency: pricing.currency, unpriced,
    periods: {
      peak: { tokens: withTotal(totalPeriods.peak), ...priced ? { cost: totalTokens > 0 ? peakCost : 0 } : {} },
      off_peak: { tokens: withTotal(totalPeriods.off_peak), ...priced ? { cost: totalTokens > 0 ? offPeakCost : 0 } : {} },
    }, routes: entries }
}
/** Sum the persisted Session usage records by Ticket and price each Ticket with the current settings. */
export function ticketUsage(store: Pick<Store, 'keys' | 'get'>, pricing: PricingConfig): Map<string, TicketUsageView> {
  const byTicket = new Map<string, Record<string, PeriodBuckets>>()
  for (const name of store.keys(KV.usage.session.prefix)) {
    const usage = store.get(name as ReturnType<typeof KV.usage.session>) as SessionUsageRecord | LegacyUsageRecord | undefined
    if (!usage) continue
    const routes = byTicket.get(usage.ticketId) ?? {}
    for (const [route, value] of Object.entries(usage.routes)) routes[route] = addPeriods(routes[route] ?? zeroPeriods(), periodsOf(value))
    byTicket.set(usage.ticketId, routes)
  }
  return new Map([...byTicket].map(([ticketId, routes]) => [ticketId, pricedUsage(routes, pricing)] as const)
    .filter(([, view]) => view.tokens.totalTokens > 0))
}
/** Sum the routes and periods of several priced Ticket views into one total, priced with the current settings. */
export function sumUsage(views: Iterable<TicketUsageView>, pricing: PricingConfig): TicketUsageView {
  const routes: Record<string, PeriodBuckets> = {}
  for (const view of views) for (const route of view.routes) {
    const buckets = { peak: route.periods.peak.tokens, off_peak: route.periods.off_peak.tokens }
    routes[route.route] = addPeriods(routes[route.route] ?? zeroPeriods(), buckets)
  }
  return pricedUsage(routes, pricing)
}
/** Host dependencies of the worker-side usage tracker. */
export interface UsageTrackerHost {
  readonly store: Pick<Store, 'get' | 'set' | 'tickets'>
  readonly context?: Pick<Context, 'sessionQuery'>
  readonly workerId: string
  report?(error: unknown): void
}
interface TrackedSession extends UsageState { ticketId: string; lastSeq: number }
/**
 * Worker-side ticket usage tracker: restores each managed Session's usage from its durable events, follows live Session
 * events into the shared Store, and backfills local persisted Sessions that predate the tracker or its period tracking.
 */
export class UsageTracker {
  private readonly states = new Map<string, TrackedSession>()
  private readonly scope: string
  constructor(private readonly host: UsageTrackerHost) { this.scope = host.workerId || 'local' }
  private key(sessionId: string) { return KV.usage.session(this.scope, sessionId) }
  private persist(sessionId: string, state: TrackedSession): void {
    this.host.store.set(this.key(sessionId), { version: 2, ticketId: state.ticketId, lastSeq: state.lastSeq, routes: state.routes,
      ...state.route ? { route: state.route } : {}, ...state.last ? { last: state.last } : {} })
  }
  /**
   * Rebuild one Session's usage from its durable events, replacing that Session's stored record so retried attempts and
   * restarts never double count.
   * @param lastSeq - Sequence number of the last event included; -1 for an empty log.
   */
  async seed(ticketId: string, sessionId: string, events: readonly UsageEvent[], lastSeq?: number): Promise<void> {
    const state = stateFromEvents(events)
    const end = lastSeq ?? events.reduce((max, event) => typeof event.seq === 'number' ? Math.max(max, event.seq) : max, -1)
    const tracked: TrackedSession = { ...state, ticketId, lastSeq: end }
    this.states.set(sessionId, tracked)
    this.persist(sessionId, tracked)
  }
  /** Fold one live Session event into its Session record; events at or before the restored sequence are ignored. */
  observe(ticketId: string, sessionId: string, event: UsageEvent): void {
    try {
      let state = this.states.get(sessionId)
      if (!state) {
        state = { ticketId, lastSeq: -1, routes: {} }
        this.states.set(sessionId, state)
      }
      if (typeof event.seq === 'number') {
        if (event.seq <= state.lastSeq) return
        state.lastSeq = event.seq
      }
      const changed = foldUsageEvent(state, event)
      if (changed || typeof event.seq === 'number') this.persist(sessionId, state)
    } catch (error) { this.host.report?.(error) }
  }
  /**
   * Read persisted local Sessions once and record ticket usage for those without a current record, such as work from
   * before usage tracking existed. Active Sessions later restore through `seed` when they load.
   */
  async backfill(): Promise<void> {
    const query = this.host.context?.sessionQuery
    if (!query || typeof query.listSessions !== 'function') return
    try {
      const sessions = await query.listSessions()
      const parents = new Map(sessions.map(session => [String(session.header.id), session.header.parentSession === undefined
        ? undefined : String(session.header.parentSession)]))
      const ticketOf = (sessionId: string): string | undefined => {
        let current: string | undefined = sessionId
        if (this.states.has(sessionId)) return undefined
        const existing = this.host.store.get(KV.usage.session(this.scope, sessionId)) as SessionUsageRecord | LegacyUsageRecord | undefined
        if (existing?.version === 2) return undefined
        for (let depth = 0; current !== undefined && depth < 8; depth++) {
          if (current.startsWith('worker-')) {
            const ticketId = current.slice('worker-'.length)
            return ticketId && this.host.store.tickets.get(ticketId) ? ticketId : undefined
          }
          current = parents.get(current)
        }
        return undefined
      }
      for (const session of sessions) {
        const sessionId = String(session.header.id)
        const ticketId = ticketOf(sessionId)
        if (!ticketId) continue
        try {
          const snapshot = await query.readSession(sessionId as SessionId)
          if (this.states.has(sessionId)) continue
          await this.seed(ticketId, sessionId, snapshot.events as readonly UsageEvent[])
        } catch (error) { this.host.report?.(error) }
      }
    } catch (error) { this.host.report?.(error) }
  }
}
