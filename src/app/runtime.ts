import { Service, type Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-api-settings-controller'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-subprocess'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { lockSync } from 'proper-lockfile'
import { Engine, key, reasonText, type EngineForSettings, type ReceiveResult, type Ticket, type Trigger } from '../core/index.ts'
import { allowedSender, settingsPolicy } from '../policy.ts'
import { processingPaused } from '../intake.ts'
import { CnHolidayService, type CnHolidayCalendar } from '../cn-holidays.ts'
import { readIntakeCalendar } from './intake-holidays.ts'
import { SourceRegistry } from '../sources/registry.ts'
import { Commands } from '../infra/commands.ts'
import type { Deployment, Machine } from '../deployment.ts'
import { environmentOf, ticketEnvironment, type Variable } from './execution-environment.ts'
import type { SetupProblem } from '../setup.ts'
import { DshExecutor, sourceTrigger, triggerMessage, workerSessionId } from '../executor/dsh.ts'
import { CONTROL_STALE_MS, WORKER_STALE_MS, controlRecord, freshWorkers, heartbeatControl, heartbeatWorker, recoverStaleWorkers } from '../executor/worker-pool.ts'
import { githubKind } from '../sources/github.ts'
import { ticketCard } from './cards.ts'
import { MasterAssessor } from './assessment.ts'
import { KV } from '../kv.ts'
import { Store } from './store.ts'
import { evalsHealth } from './views/overview.ts'
import { TextCache } from './cache.ts'
import { Effects } from './effects.ts'
import { Prompts } from './prompts.ts'
import { registerHttp, type HttpHost } from './http.ts'
import type { LinkTarget } from './views/records.ts'
import { candidateCard, repliedTo, sourceLink, type LinkHost } from './links.ts'
import { eventNotice, followupNotice } from './notices.ts'
import { pullEndNotices } from '../sources/github-pull.ts'
import { HealthBoard } from '../infra/health.ts'
import { Outbox } from './outbox.ts'
import { ThroughputAlerts } from './throughput-alerts.ts'
import { UsageTracker } from './usage.ts'
import { Passes } from './passes.ts'
import { Setup } from './setup.ts'
import { feishuKind, feishuSettings } from '../sources/feishu.ts'
import { health, type Health, type SourceContext, type SourceHost } from '../sources/host.ts'
import { Sessions } from './sessions.ts'
import { Settings } from './settings.ts'
import { sourceContextOf, type SourceContextDeps } from './source-context.ts'
import type { ResourceHost } from './resources.ts'
import { mainTools, type MainToolsHost } from './tools/main.ts'
import { executorTools, type ExecutorToolsHost } from './tools/executor.ts'

declare module '@deepseek-ai/cordis' { interface Context { orchestrator: SourceHost } }
const now = (): string => new Date().toISOString()
const POOL_TICK_MS = 2000
const REPLY_WAIT_MS = 3000
const HOLIDAY_SYNC_MS = 6 * 60 * 60 * 1000
async function waitReplies(store: Pick<Store, 'receipts'>): Promise<void> {
  const deadline = Date.now() + REPLY_WAIT_MS
  while (store.receipts.waiting().length && Date.now() < deadline) await new Promise(resolve => { setTimeout(resolve, 100) })
}

export class Runtime extends Service implements SourceHost {
  readonly store: Store
  readonly setup: Setup
  readonly prompts: Prompts
  readonly effects: Effects
  readonly sources: SourceRegistry
  readonly commands: Commands
  readonly sessions: Sessions
  readonly settings: Settings
  readonly executor: DshExecutor
  readonly assessor: MasterAssessor
  readonly outbox: Outbox
  readonly throughput: ThroughputAlerts
  readonly usage: UsageTracker
  readonly engine: Engine
  readonly passes: Passes
  readonly ready: Promise<void>
  private readonly board = new HealthBoard()
  private readonly runtimeHealth = this.board.claim('runtime', { state: 'starting', detail: '' })
  readonly masterId: string
  private readonly sourceLinks = new TextCache(200_000)
  private readonly stopped = new AbortController()
  private readonly disposers: (() => void)[] = []
  private releaseLock?: () => Promise<void>
  private closingFlag = false
  private stopping?: Promise<void>
  private poolLoop?: ReturnType<typeof setInterval>
  private holidayLoop?: ReturnType<typeof setInterval>
  private readonly holidayService: CnHolidayService
  private workerStartedAt = ''
  private readonly sourceDeps: SourceContextDeps
  private readonly toolHost: MainToolsHost & ExecutorToolsHost
  private quiet = 0
  constructor(ctx: Context, readonly machine: Machine, restart: () => void) {
    const worker = machine.role === 'worker'
    super(ctx, worker ? 'orchestrator-worker' : 'orchestrator')
    const runtime = this
    mkdirSync(machine.stateDir, { recursive: true, mode: 0o700 })
    const compromised = (error: Error) => { this.runtimeHealth.set({ state: 'error', detail: error.message }); this.stopped.abort() }
    let release: () => void
    if (worker) {
      const workerDir = join(machine.stateDir, 'workers', machine.workerId)
      mkdirSync(workerDir, { recursive: true, mode: 0o700 })
      release = lockSync(workerDir, { stale: 30_000, onCompromised: compromised })
    } else release = lockSync(machine.stateDir, { stale: 30_000, onCompromised: compromised })
    this.releaseLock = async () => { release() }
    let opened: Store | undefined
    try {
      const report = (error: unknown) => { ctx.logger.warn('dsh-superagent: %s', String(error)) }
      const store = opened = this.store = new Store(join(machine.stateDir, 'orchestrator.sqlite'), report)
      this.holidayService = new CnHolidayService()
      const setup = this.setup = new Setup({ context: ctx, machine, lifetime: this.lifetime, restart })
      const deployed = () => setup.configured()
        ? environmentOf({ deployment: setup.deployment, sources: this.sources, settings: store.settings() }) : undefined
      const feishu = () => setup.configured() && !!setup.deployment.feishu
      const prompts = this.prompts = new Prompts(store, () => machine.promptMaxChars.get(), deployed, feishu)
      const masterId = this.masterId = store.get(KV.runtime.masterId) ?? `orchestrator-${key(machine.stateDir)}`
      store.set(KV.runtime.masterId, masterId)
      const commands = this.commands = new Commands(() => setup.deployment, setup.commandEnvironment, this.lifetime)
      const board = this.board
      const effects = this.effects = new Effects(store, board, undefined, worker ? machine.workerId : '')
      const sources = this.sources = new SourceRegistry(() => store.settings(), board, kind => {
        if (!worker && kind.policy?.sync) void this.ready?.then(() => this.settings.syncable().includes(kind.kind) ? this.settings.sync(kind.kind) : undefined)
          .catch(() => {  })
        return () => {}
      })
      const controlSide = !worker
      const outbox = this.outbox = new Outbox({ store, effects, sources, commands, paused: () => this.paused() }, controlSide)
      const usage = this.usage = new UsageTracker({ store, context: ctx, workerId: machine.workerId ?? '', masterId,
        report: error => ctx.logger.warn('dsh-superagent usage tracking failed: %s', String(error)) })
      const throughput = this.throughput = new ThroughputAlerts({ store, outbox,
        channel: (source, address) => {
          const kind = sources.kind(source)
          const thread = kind?.channel?.notice?.thread?.(address, sources.instance(source)?.config ?? {}) ?? `${source}:alert`
          return { source, thread, address }
        },
        label: sessionId => {
          const ticketId = sessionId.startsWith('worker-') ? sessionId.slice('worker-'.length) : undefined
          const title = ticketId ? store.tickets.get(ticketId)?.title : undefined
          const parts = [title, machine.workerId ? `worker ${machine.workerId}` : undefined].filter(Boolean)
          return parts.length ? parts.join(' · ') : undefined
        },
        report: error => ctx.logger.warn('dsh-superagent throughput alert failed: %s', String(error)) })
      const links: LinkHost = { store, links: this.sourceLinks, commands, sources, lifetime: this.lifetime }
      const link = (trigger: Trigger, signal?: AbortSignal) => sourceLink(links, trigger, signal)
      const environment = (ticket: Ticket) => this.ticketEnvironment(ticket)
      const resources: ResourceHost = { store, pages: new TextCache(4_000_000), prompts, commands, masterId, context: ctx,
        promptVersion: id => this.sessions.promptVersion(id), mayRead: (id, revision) => this.sessions.mayRead(id, revision),
        feishuPageSize: () => feishuSettings(sources).readPageSize, sourceLink: link }
      const sessions = this.sessions = new Sessions({ context: ctx, store, prompts, effects, health: board.claim('models'), masterId,
        lifetime: this.lifetime,
        closing: () => this.closing(), environment, throughput, usage,
        tools: (agent, ticket) => ticket ? executorTools(this.toolHost, ticket) : mainTools(this.toolHost, agent) }, controlSide)
      const policyChanged: EngineForSettings['policyChanged'] = (from, to, effects) => { this.engine.policyChanged(from, to, effects) }
      this.settings = new Settings({ store, sources, engine: { policyChanged }, health: board, context: ctx, lifetime: this.lifetime, sessions,
        sourceHost: this, setup, holidays: () => { this.requestHolidaySync() }, requestPass: () => { this.passes.request() } })
      this.executor = new DshExecutor({ context: ctx, get engine() { return runtime.engine }, store, effects, health: board.claim('worker'), machine,
        lifetime: this.lifetime, sessions, closing: () => this.closing(), paused: () => this.paused(), environment, sourceLink: link,
        repliedTo: trigger => repliedTo({ store, sources }, trigger) })
      this.assessor = new MasterAssessor({ get engine() { return runtime.engine }, commands, get deployment() { return setup.deployment }, effects,
        settings: () => store.settings(), paused: () => this.paused(), threadContext: trigger => sources.threadContext(trigger),
        deliver: (id, text) => sessions.prompt(masterId, id, text, 'steer'), candidateCard: candidate => candidateCard(links, candidate) }, controlSide)
      const { assessor, executor } = this
      const policy = () => settingsPolicy(store.settings(), sources, Date.now(), readIntakeCalendar(store).dates)
      const engine = this.engine = new Engine({ repo: store, scope: sources, policy, assessor, executor,
        outbox, prepareTicket: (ticket, outcome) => executor.prepare(ticket, outcome), emit: event => {
          const notice = this.quiet ? undefined : eventNotice(event, id => store.tickets.get(id))
          if (notice) sessions.notify(...notice)
          const followed = !this.quiet && (event.type === 'trigger.received' || event.type === 'ticket.resumed' || event.type === 'trigger.followup')
          const followup = followed ? followupNotice(store, sources, event.data.triggerId) : undefined
          if (followup) sessions.relay(followup.id, followup.text)
          const ended = event.type === 'ticket.ended' ? store.tickets.get(event.data.ticketId) : undefined
          if (ended && setup.configured()) {
            const request = store.triggers.get(ended.origin.triggerId)?.text ?? ''
            for (const message of pullEndNotices(ended, request)) outbox.send(message)
          }
        } })
      const evals = board.claim('evals', { state: 'ready', detail: 'No unavailable Eval in the last hour' })
      const evaluateDue = () => { engine.evaluateDue(); evals.set(evalsHealth(store)) }
      const passes = this.passes = new Passes({ engine: { receive: trigger => engine.receive(trigger), evaluateDue }, effects,
        health: this.runtimeHealth, lifetime: this.lifetime, configured: () => setup.configured(), closing: () => this.closing() })
      this.sourceDeps = { store, engine, outbox, commands, sources, get ready() { return runtime.ready },
        get deployment() { return setup.deployment }, configured: () => setup.configured(),
        get setupProblem() { return setup.problem }, get feishuProblem() { return setup.feishuProblem }, receive: trigger => passes.receive(trigger) }
      this.toolHost = { context: ctx, engine, store, prompts, sessions, settings: this.settings, assessor, resources,
        get github() { return runtime.context({ kind: 'github', health: ['github'] }) },
        requestPass: () => { passes.request() }, sendReplies: () => controlSide ? outbox.sent() : waitReplies(store),
        quietly: run => { this.quiet++; try { return run() } finally { this.quiet-- } } }
      this.ready = this.initialize()
    } catch (error) {
      try { opened?.close() } finally { release() }
      throw error
    }
  }
  get health(): Readonly<Record<string, Health>> { return this.board.all }
  get lifetime(): AbortSignal { return this.stopped.signal }
  context(kind: { kind: string; health: readonly string[] }): SourceContext { return sourceContextOf(this.sourceDeps, kind) }
  get deployment(): Deployment { return this.setup.deployment }
  configured(): boolean { return this.setup.configured() }
  get setupProblem(): SetupProblem | undefined { return this.setup.problem }
  get feishuProblem(): SetupProblem | undefined { return this.setup.feishuProblem }
  links(): LinkTarget {
    const resolved = this.setup.configured() ? this.setup.deployment : undefined
    const links = resolved ? { ...(resolved.repositories[0] ? { repository: resolved.repositories[0] } : {}), ...(resolved.feishu ? { feishu: resolved.feishu } : {}) } : {}
    return channel => this.sources.link(channel, links)
  }
  ticketEnvironment(ticket: Ticket): Variable[] {
    const trigger = sourceTrigger(this, ticket)
    const { setup: { deployment }, sources } = this
    return ticketEnvironment({ deployment, sources, settings: this.store.settings(), ticket, ...trigger ? { trigger } : {} })
  }
  checkSetup(): void { this.setup.check() }
  receive(trigger: Trigger): ReceiveResult { return this.passes.receive(trigger) }
  idle(): Promise<void> { return this.passes.idle() }
  pump(): Promise<void> { return this.passes.pump() }
  sendReplies(): Promise<void> { return this.outbox.sent() }
  private closing(): boolean { return this.closingFlag }
  private paused(): boolean {
    return !this.setup.configured() || processingPaused(this.store.settings(), Date.now(), readIntakeCalendar(this.store).dates)
  }
  private requestHolidaySync(): void {
    if (this.machine.role === 'worker' || !this.store.settings().intake.autoHolidays) return
    void this.syncHolidays().catch(error => { this.ctx.logger.warn('dsh-superagent intake holiday sync failed: %s', String(error)) })
  }
  private async syncHolidays(force = false): Promise<CnHolidayCalendar> {
    const calendar = await this.holidayService.get(force)
    const previous = this.store.get(KV.intake.holidays)
    if (JSON.stringify(previous) !== JSON.stringify(calendar)) this.store.set(KV.intake.holidays, calendar)
    return calendar
  }
  private async refreshHolidays(): Promise<CnHolidayCalendar> { return await this.syncHolidays(true) }
  private async initialize(): Promise<void> {
    const role = this.machine.role
    if (role !== 'worker') this.disposers.push(registerHttp(this.ctx, this.httpHost()))
    if (!await this.setup.run(this.store.settings())) {
      this.runtimeHealth.set({ ...health('paused', 'setupPending'), at: now() })
      return
    }
    if (role === 'worker') {
      this.sources.register(githubKind)
      this.sources.register(feishuKind)
      const control = controlRecord(this.store)
      if (!control || control.role !== 'control' || Date.now() - Date.parse(control.at) > CONTROL_STALE_MS) {
        throw new Error('dsh-superagent worker needs a running control process (role control) on the same stateDir; start the control process first')
      }
      this.sessions.install()
      this.executor.install()
      this.workerStartedAt = now()
      heartbeatWorker(this.store, this.machine.workerId, this.workerStartedAt)
      this.executor.resume()
      this.effects.start()
      this.poolLoop = setInterval(() => { this.workerTick() }, POOL_TICK_MS)
      this.runtimeHealth.set({ state: 'ready', detail: 'Worker is ready', at: now() })
      this.backfillUsage()
      return
    }
    const workers = freshWorkers(this.store)
    if (role === 'all' && workers.length) {
      throw new Error(`dsh-superagent workers are running on this stateDir (${workers.map(worker => worker.id).join(', ')}); set role control on this process or stop the workers`)
    }
    this.sessions.install()
    this.executor.install()
    await this.sessions.ensure(this.masterId, this.machine.stateDir, 'dsh-superagent orchestrator', 'orchestrator')
    for (const id of this.settings.syncable()) await this.settings.sync(id).catch(() => {  })
    if (this.closing()) return
    this.executor.resume()
    this.passes.start()
    this.effects.start()
    heartbeatControl(this.store, role)
    this.poolLoop = setInterval(() => { this.controlTick(role) }, POOL_TICK_MS)
    this.holidayLoop = setInterval(() => { this.requestHolidaySync() }, HOLIDAY_SYNC_MS)
    this.holidayLoop.unref?.()
    this.requestHolidaySync()
    this.runtimeHealth.set({ state: 'ready', detail: 'Orchestrator is ready', at: now() })
    this.backfillUsage()
  }
  private backfillUsage(): void {
    const role = this.machine.role
    void this.usage.backfill({ tickets: role !== 'control', main: role !== 'worker' })
      .catch(error => this.ctx.logger.warn('dsh-superagent usage backfill failed: %s', String(error)))
  }
  private workerTick(): void {
    if (this.closing()) return
    try {
      heartbeatWorker(this.store, this.machine.workerId, this.workerStartedAt)
      this.effects.kick()
      this.executor.reconcile()
    } catch (error) { this.ctx.logger.warn('dsh-superagent worker tick failed: %s', String(error)) }
  }
  private controlTick(role: 'all' | 'control'): void {
    if (this.closing()) return
    try {
      heartbeatControl(this.store, role)
      if (role === 'control') {
        const recovered = recoverStaleWorkers(this.store, this.engine, Date.now(), WORKER_STALE_MS,
          (ticketId, assignmentId) => {
            this.effects.enqueue('launch', assignmentId, { ticketId, assignmentId })
          })
        if (recovered.length) this.ctx.logger.warn('dsh-superagent recovered Tickets of stalled workers: %s', recovered.join(', '))
      }
    } catch (error) { this.ctx.logger.warn('dsh-superagent control tick failed: %s', String(error)) }
  }
  private httpHost(): HttpHost {
    const runtime = this
    const { store, sources, prompts, sessions, settings, engine, executor, health, machine, masterId, ready, sourceLinks, setup, passes } = this
    return { store, sources, prompts, sessions, settings, engine, executor, health, machine, masterId, ready, sourceLinks,
      get deployment() { return setup.deployment },
      get setupProblem() { return setup.problem }, get feishuProblem() { return setup.feishuProblem },
      configured: () => setup.configured(), links: () => runtime.links(), ticketEnvironment: ticket => runtime.ticketEnvironment(ticket),
      checkSetup: () => { setup.check() }, requestPass: () => { passes.request() }, models: () => this.ctx.modelController.catalog(),
      refreshHolidays: () => runtime.refreshHolidays() }
  }
  stop(): Promise<void> { return this.stopping ??= this.shutdown() }
  private async shutdown(): Promise<void> {
    this.closingFlag = true; if (this.poolLoop) clearInterval(this.poolLoop); if (this.holidayLoop) clearInterval(this.holidayLoop)
    const passes = this.passes.stop(); this.stopped.abort()
    try {
      this.assessor.stop()
      const ids = [this.masterId, ...this.store.tickets.list().map(ticket => workerSessionId(ticket.id))]
      const agents = ids.map(id => this.ctx.agents.get(id as SessionId)).filter((agent): agent is Agent => agent !== undefined)
      for (const agent of agents) agent.cancel({ kind: 'user' }, { keepInbox: true })
      await Promise.allSettled([passes, this.effects.drain(), ...agents.map(agent => agent.whenIdle())])
      await this.executor.shutdown()
      this.executor.dispose()
      this.sessions.dispose()
      for (const dispose of this.disposers.reverse()) dispose()
      await this.ctx.sessionPersistence.flush()
    } finally {
      this.setup.restore()
      try { this.store.close() } finally {
        const unreleased = (error: unknown) => { this.ctx.logger.warn('dsh-superagent could not release its state directory lock: %s',
          String(error)) }
        await this.releaseLock?.().catch(unreleased)
      }
    }
  }
}
