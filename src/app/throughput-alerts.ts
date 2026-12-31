import { assistantStreamFirstTokenTime, type AssistantStreamRecord } from '@deepseek-ai/dsh-llm'
import { key, type ChannelRef } from '../core/index.ts'
import type { Outbox } from './outbox.ts'
import type { Store } from './store.ts'

export interface ThroughputEvent { readonly type: string; readonly seq?: number; readonly time: number; readonly data?: unknown }
export interface ThroughputAlertsHost {
  readonly store: Pick<Store, 'settings'>
  readonly outbox: Pick<Outbox, 'send'>
  channel(source: string, address: Record<string, string>): ChannelRef
  label?(sessionId: string): string | undefined
  report?(error: unknown): void
}
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const ordinal = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
function usageOutputTokens(usage: unknown): number | null {
  const value = record(usage)?.outputTokens
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}
function streamFirstToken(stream: unknown): number | null {
  if (!Array.isArray(stream)) return null
  const time = assistantStreamFirstTokenTime(stream as readonly AssistantStreamRecord[])
  return typeof time === 'number' && Number.isFinite(time) ? time : null
}
export function throughputAlertText(sessionId: string, label: string | undefined, tokensPerSecond: number, threshold: number): string {
  const title = label?.replace(/\s+/g, ' ').trim().slice(0, 60)
  const name = title ? `${sessionId}（${title}）` : sessionId
  return `[吞吐告警] 会话 ${name} 的 token 吞吐降到约 ${tokensPerSecond.toFixed(1)} tokens/s，低于阈值 ${threshold} tokens/s。`
}
interface SessionState {
  seq: number
  open: { turn: number; step: number; firstTokenTime: number | null } | null
  low: number
  lastAlertAt?: number
}
export class ThroughputAlerts {
  private readonly sessions = new Map<string, SessionState>()
  constructor(private readonly host: ThroughputAlertsHost) {}

  clear(sessionId: string): void { this.sessions.delete(sessionId) }

  observe(sessionId: string, event: ThroughputEvent): void {
    try { this.handle(sessionId, event) }
    catch (error) { this.host.report?.(error) }
  }

  private handle(sessionId: string, event: ThroughputEvent): void {
    if (!Number.isFinite(event.time) || event.time < 0) return
    let state = this.sessions.get(sessionId)
    if (!state) { state = { seq: -1, open: null, low: 0 }; this.sessions.set(sessionId, state) }
    if (event.seq !== undefined) {
      const seq = ordinal(event.seq)
      if (seq === undefined || seq <= state.seq) return
      state.seq = seq
    }
    const data = record(event.data)
    if (!data) return
    if (event.type === 'step/start') {
      const turn = ordinal(data.turn), step = ordinal(data.step)
      if (turn === undefined || step === undefined) return
      state.open = { turn, step, firstTokenTime: null }
      return
    }
    if (event.type === 'step/end' || event.type === 'turn/end') { state.open = null; return }
    if (event.type === 'assistant/attempt') {
      const open = state.open, turn = ordinal(data.turn), step = ordinal(data.step)
      if (!open || open.turn !== turn || open.step !== step || open.firstTokenTime !== null) return
      const first = streamFirstToken(data.stream)
      if (first !== null) open.firstTokenTime = first
      return
    }
    if (event.type !== 'assistant/message') return
    const turn = ordinal(data.turn), step = ordinal(data.step)
    if (turn === undefined || step === undefined) return
    const open = state.open
    const matching = open !== null && open.turn === turn && open.step === step
    const first = (matching ? open.firstTokenTime : null) ?? streamFirstToken(data.stream)
    if (matching) state.open = null
    if (first === null || first >= event.time) return
    const tokens = usageOutputTokens(data.usage)
    if (tokens === null || tokens <= 0) return
    const decodeMs = event.time - first
    const config = this.host.store.settings().alerts
    if (decodeMs < config.minDecodeMs) return
    const tokensPerSecond = tokens / (decodeMs / 1000)
    if (tokensPerSecond >= config.minTokensPerSecond) { state.low = 0; return }
    state.low += 1
    if (state.low < config.consecutiveSteps) return
    if (!config.enabled || !config.channel) return
    if (state.lastAlertAt !== undefined && event.time - state.lastAlertAt < config.cooldownMinutes * 60_000) return
    state.lastAlertAt = event.time
    const channel = this.host.channel(config.channel.source, config.channel.address)
    const text = throughputAlertText(sessionId, this.host.label?.(sessionId), tokensPerSecond, config.minTokensPerSecond)
    this.host.outbox.send({ id: key('throughput-alert', sessionId, `${turn}:${step}`), channel, text, kind: 'notice' })
  }
}
