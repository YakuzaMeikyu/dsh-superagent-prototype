/** Role default-model seeding over DSH's in-memory Session: the first request uses the role model without changing the host default. */
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { agentEvents, type Agent, type ModelSelection } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { initializeRoleModel } from '../src/app/role-models.ts'
const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())); vi.restoreAllMocks() })
type RecordedEvent = { type: string; data: any }
/**
 * The slice of DSH 0.3's `Session` that role-model seeding touches: durable events in append order, the latest request header,
 * and both append forms (the single-event overload and the batch form that 0.4 keeps). DSH's real `Session` class lives in
 * `@deepseek-ai/dsh-session-store` and can only be built over SessionData, which a unit test here does not own.
 */
class RecordingSession {
  readonly id = 'role-model'
  readonly events: RecordedEvent[] = []
  append<T extends string>(type: T, data: any): RecordedEvent
  append(inputs: readonly (readonly [string, any])[]): RecordedEvent[]
  append(...args: any[]): RecordedEvent | RecordedEvent[] {
    if (Array.isArray(args[0])) {
      const added = (args[0] as readonly (readonly [string, any])[]).map(([type, data]) => ({ type, data }))
      this.events.push(...added)
      return added
    }
    const event = { type: args[0] as string, data: args[1] as any }
    this.events.push(event)
    return event
  }
  snapshotEvents(): readonly RecordedEvent[] { return this.events }
  requestHeader(): { config: ModelSelection } | undefined {
    const header = [...this.events].reverse().find(event => event.type === 'request/header')
    return header?.data?.header as { config: ModelSelection } | undefined
  }
}
async function fixture() {
  const ctx = new Context(); contexts.push(ctx)
  // DSH 0.3's SystemPrompt injects `sessionProjections`; no Session is assembled here, so a registration handle is enough.
  ctx.reflect.provide('sessionProjections', { register: vi.fn(async () => ({ stateOf: () => ({}), readerFor: () => () => ({}), dispose: async () => {} })) })
  await ctx.plugin(SystemPrompt)
  const resolve = vi.fn(async value => value)
  const flush = vi.fn(async () => {})
  ctx.reflect.provide('llm', { resolveCallConfig: resolve })
  ctx.reflect.provide('sessionPersistence', { flush })
  const session = new RecordingSession()
  const agent = { ctx, session } as unknown as Agent
  const fallback = { provider: 'host', model: 'default', reasoningEffort: ReasoningEffortId('high') }
  /** DSH's own route for a step: the latest recorded request header or pending selection, else the Agent's initial options. */
  const current = (): ModelSelection => {
    let selection: ModelSelection = fallback
    for (const event of session.snapshotEvents()) {
      if (event.type === 'model/selection') selection = event.data
      else if (event.type === 'request/header') selection = event.data.header.config
    }
    return selection
  }
  const request = () => agentEvents(ctx, agent).waterfall('agent/request', { turn: 1, step: 1, signal: new AbortController().signal }, async () => current())
  const record = (selection: ModelSelection) => {
    const [event] = session.append([['request/header', { header: { config: selection }, reason: 'initial' }]])
    ctx.emit('session/event', session as never, event as never)
  }
  return { ctx, agent, session, resolve, flush, request, record }
}
it('keeps prompt variables and initial routing on the role model without saving the host default', async () => {
  const { ctx, agent, request, record, flush } = await fixture()
  await initializeRoleModel(ctx, agent, { provider: 'worker-provider', model: 'worker-model' })
  expect((await ctx.systemPrompt.assemble()).variables).toMatchObject({ provider: 'worker-provider', model: 'worker-model' })
  const selected = await request()
  expect(selected).toEqual({ provider: 'worker-provider', model: 'worker-model' })
  expect(agent.session.snapshotEvents().some(event => event.type === 'model/selection')).toBe(true)
  expect(flush).toHaveBeenCalledOnce()
  record(selected)
  // A retry of the same assembled step keeps the same model even after the header is persisted.
  expect(await request()).toEqual(selected)
  await ctx.systemPrompt.assemble()
  expect(await request()).toEqual(selected)
})
it('lets a later explicit selection win without changing the in-flight assembled step', async () => {
  const { ctx, agent, request } = await fixture()
  await initializeRoleModel(ctx, agent, { provider: 'worker', model: 'one' })
  await ctx.systemPrompt.assemble()
  const manual = { provider: 'manual', model: 'two', reasoningEffort: ReasoningEffortId('low') }
  const [event] = agent.session.append([['model/selection', manual]])
  ctx.emit('session/event', agent.session as never, event as never)
  expect(await request()).toEqual({ provider: 'worker', model: 'one' })
  await ctx.systemPrompt.assemble()
  expect(await request()).toEqual(manual)
})
it.each(['header', 'selection'])('preserves a resumed Session with existing %s', async kind => {
  const { ctx, agent, resolve } = await fixture()
  const existing = { provider: 'existing', model: 'keep' }
  if (kind === 'header') agent.session.append([['request/header', { header: { config: existing }, reason: 'initial' }]])
  else agent.session.append([['model/selection', existing]])
  await initializeRoleModel(ctx, agent, { provider: 'worker', model: 'new' })
  expect(resolve).not.toHaveBeenCalled()
})
it('inherits the host when unset and fails unavailable routes before recording a selection', async () => {
  const { ctx, agent, resolve, request } = await fixture()
  await initializeRoleModel(ctx, agent, null)
  await ctx.systemPrompt.assemble()
  expect(await request()).toMatchObject({ provider: 'host', model: 'default' })
  resolve.mockRejectedValueOnce(new Error('unknown provider'))
  await expect(initializeRoleModel(ctx, agent, { provider: 'unknown', model: 'x' })).rejects.toThrow('unknown provider')
  expect(agent.session.snapshotEvents().some(event => event.type === 'model/selection')).toBe(false)
})
