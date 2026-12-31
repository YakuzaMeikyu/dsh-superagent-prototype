export class Later extends Error {}
export const FAILURES_BEFORE_ERROR = 3
export const CLAIM_LEASE_MS = 120_000, CLAIM_REFRESH_MS = 20_000
import type { HealthBoard, HealthEntry } from '../infra/health.ts'
import type { Store } from './store.ts'

export interface EffectPayloads {
  assessment: { triggerId: string }
  launch: { ticketId: string; assignmentId: string }
  delivery: { ticketId: string }
  relay: { text: string }
  notice: { value: Record<string, unknown>; summary: string }
  reply: Record<string, never>
}
export type EffectKind = keyof EffectPayloads
interface Handler<K extends EffectKind> {
  run: (payload: EffectPayloads[K], key: string) => Promise<void>
  limit: () => number
  retry: readonly [number, number]
  ordered: boolean
  quiet: boolean
  claim: boolean
  claims?: (payload: EffectPayloads[K]) => boolean
}
type Options<K extends EffectKind> = Partial<Pick<Handler<K>, 'limit' | 'retry' | 'ordered' | 'quiet' | 'claim' | 'claims'>>
interface Row { key: string; value: string; seq: number; generation: number; attempts: number; due: number; owner: string; lease: number }
type Task = { kind: EffectKind; key: string; done: Promise<void> }

export class Effects {
  private readonly handlers = new Map<EffectKind, Handler<never>>()
  private readonly health = new Map<EffectKind, HealthEntry>()
  private readonly tasks = new Set<Task>()
  private readonly broken = new Set<EffectKind>()
  private seq: number
  private scheduled = false
  private started = false
  private stopped = false
  constructor(private readonly store: Store, private readonly board: Pick<HealthBoard, 'claim'>, private readonly now = () => Date.now(),
    private readonly owner = '') {
    this.seq = Number(store.db.prepare('SELECT IFNULL(MAX(seq), 0) AS seq FROM effect').get()?.seq ?? 0)
  }
  enqueue<K extends EffectKind>(kind: K, key: string, payload: EffectPayloads[K]): void {
    this.store.db.prepare(`INSERT INTO effect (kind, key, value, seq, due, since) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(kind, key) DO UPDATE
      SET value = excluded.value, generation = generation + 1, attempts = 0, error = '', due = excluded.due, owner = '', lease = 0`)
      .run(kind, key, JSON.stringify(payload), ++this.seq, this.now(), new Date(this.now()).toISOString())
    this.kick()
  }
  handle<K extends EffectKind>(kind: K, run: Handler<K>['run'], options: Options<K> = {}): void {
    if (this.handlers.has(kind)) throw new Error(`The ${kind} effects already have a handler`)
    this.health.set(kind, this.board.claim(kind))
    const { limit = () => 1, retry = [2000, 60_000], ordered = false, quiet = false, claim = false, claims } = options
    this.handlers.set(kind, { run, limit: ordered ? () => Math.min(1, limit()) : limit, retry, ordered, quiet, claim, claims } as unknown as Handler<never>)
    this.report(kind)
    this.kick()
  }
  pending(kind: EffectKind, key?: string): boolean {
    return key === undefined ? !!this.store.db.prepare('SELECT 1 FROM effect WHERE kind = ? LIMIT 1').get(kind) : !!this.store.db.prepare('SELECT 1 FROM effect WHERE kind = ? AND key = ?').get(kind, key)
  }
  cancel(kind: EffectKind, key: string): void {
    this.store.db.prepare('DELETE FROM effect WHERE kind = ? AND key = ?').run(kind, key)
    this.store.afterCommit(() => { this.report(kind) })
  }
  start(): void { this.started = true; this.kick() }
  kick(): void {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => { this.scheduled = false; this.dispatch() })
  }
  async idle(kind?: EffectKind): Promise<void> {
    for (;;) {
      this.dispatch()
      const running = [...this.tasks].filter(task => kind === undefined || task.kind === (kind as EffectKind)).map(task => task.done)
      if (!running.length) return
      await Promise.allSettled(running)
    }
  }
  async drain(): Promise<void> {
    this.stopped = true
    await Promise.allSettled([...this.tasks].map(task => task.done))
  }
  private dispatch(): void {
    if (!this.started || this.stopped) return
    const now = this.now()
    for (const [kind, handler] of this.handlers) {
      try {
        const running = new Set([...this.tasks].filter(task => task.kind === kind).map(task => task.key))
        const limit = handler.ordered ? 1 : 64 + running.size
        const rows = (handler.ordered
          ? this.store.db.prepare('SELECT key, value, seq, generation, attempts, due, owner, lease FROM effect WHERE kind = ? ORDER BY seq LIMIT 1').all(kind)
          : this.store.db.prepare('SELECT key, value, seq, generation, attempts, due, owner, lease FROM effect WHERE kind = ? AND due <= ? ORDER BY seq LIMIT ?')
            .all(kind, now, limit)) as unknown as Row[]
        const ready = handler.ordered && running.size ? [] : rows.filter(row => row.due <= now && !running.has(row.key))
        let room = ready.length ? handler.limit() - running.size : 0
        for (const row of ready) {
          if (room-- <= 0) break
          const payload = JSON.parse(row.value) as never
          if (handler.claims && !handler.claims(payload)) { room++; continue }
          if (handler.claim && this.owner) {
            if (row.owner && row.owner !== this.owner && row.lease > now) { room++; continue }
            if (!this.claim(kind, row, now)) { room++; continue }
            row.owner = this.owner
          }
          this.run(kind, handler, row, payload)
        }
        if (this.broken.delete(kind)) this.report(kind)
      } catch (error) { this.failed(kind, error) }
    }
  }
  private claim(kind: EffectKind, row: Row, now: number): boolean {
    const changed = this.store.db.prepare(`UPDATE effect SET owner = ?, lease = ? WHERE kind = ? AND key = ? AND seq = ? AND generation = ?
      AND (owner = '' OR owner = ? OR lease < ?)`).run(this.owner, now + CLAIM_LEASE_MS, kind, row.key, row.seq, row.generation, this.owner, now)
    return Number(changed.changes) > 0
  }
  private run(kind: EffectKind, handler: Handler<never>, row: Row, payload: never): void {
    const task: Task = { kind, key: row.key, done: Promise.resolve() }
    task.done = this.attempt(kind, handler, row, payload)
      .catch((error: unknown) => { this.failed(kind, error) })
      .finally(() => { this.tasks.delete(task); this.kick() })
    this.tasks.add(task)
  }
  private async attempt(kind: EffectKind, handler: Handler<never>, row: Row, payload: never): Promise<void> {
    const claimed = handler.claim && !!this.owner
    const own = claimed ? 'kind = ? AND key = ? AND seq = ? AND generation = ? AND owner = ?' : 'kind = ? AND key = ? AND seq = ? AND generation = ?'
    const ownRow = (claimed ? [kind, row.key, row.seq, row.generation, this.owner] : [kind, row.key, row.seq, row.generation]) as [string, string, number, number]
    const refresh = claimed ? setInterval(() => {
      try { this.store.db.prepare(`UPDATE effect SET lease = ? WHERE ${own}`).run(this.now() + CLAIM_LEASE_MS, ...ownRow) }
      catch (error) { this.failed(kind, error) }
    }, CLAIM_REFRESH_MS) : undefined
    refresh?.unref?.()
    let failure: { error: unknown } | undefined
    try { await handler.run(payload, row.key) } catch (error) { failure = { error } }
    finally { if (refresh) clearInterval(refresh) }
    if (!failure) this.store.db.prepare(`DELETE FROM effect WHERE ${own}`).run(...ownRow)
    else if (this.stopped) {
      if (claimed) this.store.db.prepare(`UPDATE effect SET owner = '', lease = 0 WHERE ${own}`).run(...ownRow)
      return
    }
    else if (failure.error instanceof Later) {
      this.store.db.prepare(`UPDATE effect SET ${claimed ? "owner = '', lease = 0, " : ''}due = ? WHERE ${own}`).run(this.now() + handler.retry[0], ...ownRow)
    } else {
      const wait = Math.min(handler.retry[1], handler.retry[0] * 2 ** Math.min(row.attempts, 16))
      this.store.db.prepare(`UPDATE effect SET attempts = attempts + 1, error = ?, due = ?${claimed ? ", owner = '', lease = 0" : ''} WHERE ${own}`)
        .run(String(failure.error).slice(0, 1000), this.now() + wait, ...ownRow)
    }
    if (!this.stopped) this.report(kind)
  }
  private failed(kind: EffectKind, error: unknown): void {
    this.broken.add(kind)
    this.health.get(kind)?.set({ state: 'error', detail: `The effect queue failed: ${String(error)}`, at: new Date(this.now()).toISOString() })
  }
  private report(kind: EffectKind): void {
    const row = this.store.db.prepare(`SELECT COUNT(*) AS waiting, MIN(since) AS since, MAX(attempts) AS attempts,
      (SELECT error FROM effect WHERE kind = ? AND attempts > 0 ORDER BY seq DESC LIMIT 1) AS error FROM effect WHERE kind = ?`).get(kind, kind)
    const waiting = Number(row?.waiting ?? 0)
    const failing = Number(row?.attempts ?? 0) >= FAILURES_BEFORE_ERROR && !this.handlers.get(kind)?.quiet
    const detail = waiting ? `${waiting} waiting since ${String(row?.since)}` : 'Nothing waiting'
    this.health.get(kind)?.set(failing
      ? { state: 'error', detail: `${detail}; the last failure: ${String(row?.error)}`, at: new Date(this.now()).toISOString() }
      : { state: 'ready', detail, at: new Date(this.now()).toISOString() })
  }
}
