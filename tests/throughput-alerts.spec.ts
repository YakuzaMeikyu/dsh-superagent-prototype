import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import type { OutboundMessage } from '../src/core/index.ts'
import { key } from '../src/core/index.ts'
import { ThroughputAlerts, throughputAlertText, type ThroughputEvent } from '../src/app/throughput-alerts.ts'
import { SettingsSchema } from '../src/policy.ts'
import type { SourceKind } from '../src/sources/kind.ts'
import { startRuntime, type Host } from './fixtures/host.ts'

const BASE = Date.parse('2026-09-21T08:00:00Z')
function settingsStore(value: unknown) {
  let settings = SettingsSchema.parse({ alerts: value })
  return { settings: () => settings, set: (next: unknown) => { settings = SettingsSchema.parse({ alerts: next }) } }
}
function message(seq: number, turn: number, step: number, firstToken: number, end: number, outputTokens: number): ThroughputEvent {
  return { type: 'assistant/message', seq, time: end, data: { turn, step, usage: { outputTokens },
    stream: [{ type: 'chunk', time: firstToken, chunk: { type: 'text-delta', index: 0, text: 'x' } }],
    message: createAssistantMessage({ content: [{ type: 'text', text: 'x' }], source: { provider: 'provider-a', model: 'model-a' } }) } }
}
function stepEvents(seq: number, turn: number, step: number, firstToken: number, end: number, outputTokens: number): ThroughputEvent[] {
  return [{ type: 'step/start', seq, time: firstToken - 100, data: { turn, step } },
    message(seq + 1, turn, step, firstToken, end, outputTokens)]
}
function harness(alerts: unknown, overrides: Partial<{ label: (id: string) => string | undefined; channel: (source: string, address: Record<string, string>) => { source: string; thread: string; address: Record<string, string> } }> = {}) {
  const store = settingsStore(alerts)
  const sent: OutboundMessage[] = []
  const monitor = new ThroughputAlerts({
    store,
    outbox: { send: (item: OutboundMessage) => { sent.push(item) } },
    channel: overrides.channel ?? ((source, address) => ({ source, thread: `${source}:alert`, address })),
    ...overrides.label ? { label: overrides.label } : {},
  })
  return { monitor, sent, store }
}
const low = { enabled: true, channel: { source: 'wechat', address: {} }, minTokensPerSecond: 50, minDecodeMs: 1000,
  consecutiveSteps: 1, cooldownMinutes: 10 }

it('measures throughput as output tokens over decode time and names the Session, Ticket and approximate speed', () => {
  const { monitor, sent } = harness(low, { label: id => id === 'worker-t1' ? '修复回归' : undefined })
  for (const event of stepEvents(1, 1, 1, BASE + 200, BASE + 2200, 20)) monitor.observe('worker-t1', event)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ id: key('throughput-alert', 'worker-t1', '1:1'), kind: 'notice',
    channel: { source: 'wechat', thread: 'wechat:alert', address: {} } })
  expect(sent[0]!.text).toBe(throughputAlertText('worker-t1', '修复回归', 10, 50))
  expect(sent[0]!.text).toContain('worker-t1（修复回归）')
  expect(sent[0]!.text).toContain('10.0 tokens/s')
  const long = throughputAlertText('s', '标题'.repeat(60), 1, 50)
  expect(long).toContain(`s（${'标题'.repeat(30)}）`)
  expect(long).not.toContain('标题'.repeat(31))
})

it('does not alert for a fast short step, a recovered step, or a missing timing or usage or an out-of-order duplicate', () => {
  const { monitor, sent } = harness({ ...low, consecutiveSteps: 2 })
  monitor.observe('s', { type: 'step/start', seq: 1, time: BASE, data: { turn: 1, step: 1 } })
  monitor.observe('s', message(2, 1, 1, BASE + 100, BASE + 300, 8))
  monitor.observe('s', { type: 'step/start', seq: 3, time: BASE + 1000, data: { turn: 1, step: 2 } })
  monitor.observe('s', message(4, 1, 2, BASE + 1100, BASE + 2100, 0))
  monitor.observe('s', { type: 'step/start', seq: 5, time: BASE + 3000, data: { turn: 1, step: 3 } })
  monitor.observe('s', { type: 'assistant/message', seq: 6, time: BASE + 5000, data: { turn: 1, step: 3, usage: { outputTokens: 10 }, stream: [] } })
  monitor.observe('s', { type: 'step/start', seq: 7, time: BASE + 6000, data: { turn: 1, step: 4 } })
  monitor.observe('s', message(8, 1, 4, BASE + 6100, BASE + 8100, 20))
  monitor.observe('s', { type: 'step/start', seq: 9, time: BASE + 9000, data: { turn: 1, step: 5 } })
  monitor.observe('s', message(10, 1, 5, BASE + 9100, BASE + 11100, 200))
  monitor.observe('s', { type: 'step/start', seq: 11, time: BASE + 12000, data: { turn: 1, step: 6 } })
  monitor.observe('s', message(12, 1, 6, BASE + 12100, BASE + 14100, 20))
  monitor.observe('s', message(8, 1, 4, BASE + 6100, BASE + 8100, 20))
  expect(sent).toHaveLength(0)
})

it('uses the first token of a failed attempt and ignores a step without stream timing', () => {
  const { monitor, sent } = harness(low)
  monitor.observe('s', { type: 'step/start', seq: 1, time: BASE, data: { turn: 1, step: 1 } })
  monitor.observe('s', { type: 'assistant/attempt', seq: 2, time: BASE + 1000, data: { turn: 1, step: 1,
    stream: [{ type: 'chunk', time: BASE + 200, chunk: { type: 'text-delta', index: 0, text: 'x' } }] } })
  monitor.observe('s', { type: 'assistant/message', seq: 3, time: BASE + 2200, data: { turn: 1, step: 1, usage: { outputTokens: 20 }, stream: [] } })
  expect(sent).toHaveLength(1)
  expect(sent[0]!.text).toContain('10.0 tokens/s')
  monitor.observe('s', { type: 'step/end', seq: 4, time: BASE + 2201, data: { turn: 1, step: 1 } })
  monitor.observe('s', { type: 'step/start', seq: 5, time: BASE + 3000, data: { turn: 1, step: 2 } })
  monitor.observe('s', { type: 'assistant/message', seq: 6, time: BASE + 5000, data: { turn: 1, step: 2, usage: { outputTokens: 20 }, stream: [] } })
  expect(sent).toHaveLength(1)
})

it('requires consecutive low steps and waits for the cooldown before another alert for the same Session', () => {
  const { monitor, sent } = harness({ ...low, consecutiveSteps: 2, cooldownMinutes: 5 })
  for (const event of stepEvents(1, 1, 1, BASE + 100, BASE + 2100, 20)) monitor.observe('s', event)
  expect(sent).toHaveLength(0)
  for (const event of stepEvents(3, 1, 2, BASE + 1100, BASE + 3100, 30)) monitor.observe('s', event)
  expect(sent).toHaveLength(1)
  for (const event of stepEvents(5, 1, 3, BASE + 5000, BASE + 7000, 10)) monitor.observe('s', event)
  expect(sent).toHaveLength(1)
  for (const event of stepEvents(7, 1, 4, BASE + 400_000, BASE + 402_000, 10)) monitor.observe('s', event)
  expect(sent).toHaveLength(2)
  for (const event of stepEvents(9, 1, 5, BASE + 500_000, BASE + 502_000, 10)) monitor.observe('s', event)
  expect(sent).toHaveLength(2)
  for (const event of stepEvents(11, 1, 6, BASE + 502_100, BASE + 502_300, 1)) monitor.observe('s', event)
  for (const event of stepEvents(13, 1, 7, BASE + 503_000, BASE + 504_600, 100)) monitor.observe('s', event)
  for (const event of stepEvents(15, 1, 8, BASE + 505_000, BASE + 505_200, 1)) monitor.observe('s', event)
  for (const event of stepEvents(17, 1, 9, BASE + 1_000_000, BASE + 1_002_000, 10)) monitor.observe('s', event)
  expect(sent).toHaveLength(2)
})

it('stays silent while disabled or without a channel, and follows later settings for the next low step', () => {
  const store = settingsStore({ ...low, enabled: false })
  const sent: OutboundMessage[] = []
  const monitor = new ThroughputAlerts({ store, outbox: { send: item => { sent.push(item) } },
    channel: (source, address) => ({ source, thread: `${source}:alert`, address }) })
  for (const event of stepEvents(1, 1, 1, BASE, BASE + 2000, 20)) monitor.observe('s', event)
  expect(sent).toHaveLength(0)
  store.set({ ...low, enabled: true, channel: null })
  for (const event of stepEvents(3, 1, 2, BASE + 10_000, BASE + 12_000, 20)) monitor.observe('s', event)
  expect(sent).toHaveLength(0)
  store.set({ ...low, enabled: true, channel: { source: 'github', address: { number: '42' } } })
  for (const event of stepEvents(5, 1, 3, BASE + 20_000, BASE + 22_000, 20)) monitor.observe('s', event)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.channel).toEqual({ source: 'github', thread: 'github:alert', address: { number: '42' } })
})

let h: Host | undefined
afterEach(async () => { await h?.stop(); h = undefined })

it('validates the alerts block and delivers an alert from the control process through a mounted Channel', async () => {
  h = await startRuntime()
  const { settings, store, sources } = h.runtime
  const base = { minTokensPerSecond: 50, minDecodeMs: 1000, consecutiveSteps: 1, cooldownMinutes: 10 }
  await expect(settings.save('alerts', { ...base, enabled: true, channel: null }, 0, 'panel'))
    .rejects.toThrow('Select a channel before enabling throughput alerts')
  await expect(settings.save('alerts', { ...base, enabled: true, channel: { source: 'missing', address: {} } }, 0, 'panel'))
    .rejects.toThrow(/alert channel missing is unavailable/i)
  await expect(settings.save('alerts', { ...base, enabled: true, channel: { source: 'github', address: {} } }, 0, 'panel'))
    .rejects.toThrow(/Invalid target address for alert channel github/i)
  const sent: OutboundMessage[] = []
  const probe = { kind: 'probe', title: { zh: '探针', en: 'Probe' }, description: { zh: '', en: '' }, health: [],
    schema: z.object({}).strict(), fields: [],
    channel: { send: async (_host: unknown, item: OutboundMessage) => { sent.push(item); return 'sent' as const },
      link: () => ({ url: '', label: { zh: '探针', en: 'Probe' } }) } } as SourceKind<Record<string, never>>
  sources.register(probe)
  await settings.save('alerts', { ...base, enabled: true, channel: { source: 'probe', address: { target: 'ops' } } }, 0, 'panel')
  expect(store.settings().alerts).toMatchObject({ enabled: true, channel: { source: 'probe', address: { target: 'ops' } } })
  expect(settings.view().alerts).toMatchObject({ revision: 1, value: { enabled: true } })
  const master = h.agents.get(h.runtime.masterId)! as unknown as { session: unknown }
  h.ctx.emit('session/event', master.session as never, { type: 'step/start', seq: 1, time: BASE, data: { turn: 1, step: 1 } } as never)
  h.ctx.emit('session/event', master.session as never, { type: 'assistant/message', seq: 2, time: BASE + 2200,
    data: { turn: 1, step: 1, usage: { outputTokens: 20 },
      stream: [{ type: 'chunk', time: BASE + 200, chunk: { type: 'text-delta', index: 0, text: 'x' } }] } } as never)
  await h.runtime.pump()
  await h.runtime.sendReplies()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ kind: 'notice', channel: { source: 'probe', thread: 'probe:alert', address: { target: 'ops' } } })
  expect(sent[0]!.text).toContain(h.runtime.masterId)
  expect(sent[0]!.text).toContain('10.0 tokens/s')
  expect(h.runtime.outbox.status(sent[0]!.id)).toBe('sent')
})
