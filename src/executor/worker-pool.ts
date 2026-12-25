/** Shared-store coordination between a control process and DSH worker processes: heartbeats, ticket ownership, and recovery. */
import { KV } from '../kv.ts'
import type { Store } from '../app/store.ts'
import type { EngineForExecutor } from '../core/index.ts'
import { latestAssignment, liveTicket, runningAssignment } from '../core/index.ts'
import type { Role } from '../deployment.ts'

/** How often worker and control processes refresh their heartbeat records. */
export const WORKER_HEARTBEAT_MS = 5000
/** A worker whose heartbeat is older than this is treated as stalled and its tickets are recovered by the control process. */
export const WORKER_STALE_MS = 5 * 60_000
/** How long a worker waits for a control heartbeat newer than this when it starts. */
export const CONTROL_STALE_MS = 60_000
type PoolStore = Pick<Store, 'get' | 'set' | 'delete' | 'keys' | 'tickets' | 'atomic'>
type Owner = { workerId: string; assignmentId: string; at: string }

/** Reads the worker that owns `ticketId`, if any. */
export const ownerOf = (store: Pick<Store, 'get'>, ticketId: string): Owner | undefined => store.get(KV.workers.owner(ticketId))
/** The worker heartbeat record for `workerId`. */
export const workerRecord = (store: Pick<Store, 'get'>, workerId: string) => store.get(KV.workers.worker(workerId))
/** The control heartbeat record and the role it runs. */
export const controlRecord = (store: Pick<Store, 'get'>) => store.get(KV.workers.control)

/** Refreshes a worker's heartbeat record, preserving its start time. */
export function heartbeatWorker(store: Pick<Store, 'set'>, workerId: string, startedAt: string, at = new Date().toISOString()): void {
  store.set(KV.workers.worker(workerId), { id: workerId, startedAt, heartbeatAt: at, pid: process.pid })
}
/** Refreshes the control process's heartbeat and role record. */
export function heartbeatControl(store: Pick<Store, 'set'>, role: Role, at = new Date().toISOString()): void {
  store.set(KV.workers.control, { role, at, pid: process.pid })
}
/** Workers whose heartbeat is not older than `staleMs`, newest first. */
export function freshWorkers(store: Pick<Store, 'get' | 'keys'>, now = Date.now(), staleMs = WORKER_STALE_MS) {
  return store.keys(KV.workers.worker).flatMap(key => {
    const record = store.get(key)
    return record && now - Date.parse(record.heartbeatAt) <= staleMs ? [record] : []
  }).sort((a, b) => a.id.localeCompare(b.id))
}
/** Panel capacity for the pool: each fresh worker enforces the per-worker limit, and one process's worth is shown when no worker is registered. */
export const poolMaxWorkers = (store: Pick<Store, 'get' | 'keys'>, maxWorkers: number, now = Date.now()): number =>
  maxWorkers * Math.max(1, freshWorkers(store, now).length)
/** Whether the control heartbeat exists, names `role`, and is not older than `staleMs`. */
export function controlIsFresh(store: Pick<Store, 'get'>, role: Role, now = Date.now(), staleMs = CONTROL_STALE_MS): boolean {
  const record = controlRecord(store)
  return !!record && record.role === role && now - Date.parse(record.at) <= staleMs
}
/**
 * Records that `workerId` runs the ticket's `assignmentId` after claiming its launch.
 * A ticket owned by another worker, or already owned for another running Assignment by the same worker, keeps its owner and returns false.
 */
export function claimOwner(store: Pick<Store, 'get' | 'set' | 'atomic'>, ticketId: string, workerId: string, assignmentId: string,
  at = new Date().toISOString()): boolean {
  return store.atomic(() => {
    const current = ownerOf(store, ticketId)
    if (current && current.workerId !== workerId) return false
    if (!current || current.assignmentId !== assignmentId) store.set(KV.workers.owner(ticketId), { workerId, assignmentId, at })
    return true
  })
}
/** Drops the ownership record of `ticketId` when it belongs to `workerId` (or to any worker when omitted). */
export function releaseOwner(store: Pick<Store, 'get' | 'delete' | 'atomic'>, ticketId: string, workerId?: string): void {
  store.atomic(() => {
    const current = ownerOf(store, ticketId)
    if (current && (workerId === undefined || current.workerId === workerId)) store.delete(KV.workers.owner(ticketId))
  })
}
/** The tickets owned by `workerId`, with their ownership records. */
export function ownedTickets(store: Pick<Store, 'get' | 'keys'>, workerId: string): { ticketId: string; owner: Owner }[] {
  return store.keys(KV.workers.owner).flatMap(key => {
    const owner = store.get(key)
    return owner?.workerId === workerId ? [{ ticketId: key.slice(KV.workers.owner.prefix.length), owner }] : []
  })
}
/**
 * Handles workers whose heartbeat is older than `staleMs`: clears each ownership record and lets a running Assignment restart on
 * any worker through the Engine. A pending Assignment loses its owner and is queued for launch again through `requeue` when given.
 * The stalled worker's record is removed.
 * @returns the IDs of the stalled workers that were recovered.
 */
export function recoverStaleWorkers(store: PoolStore, engine: Pick<EngineForExecutor, 'assignmentInterrupted'>, now = Date.now(),
  staleMs = WORKER_STALE_MS, requeue?: (ticketId: string, assignmentId: string) => void): string[] {
  const recovered: string[] = []
  for (const key of store.keys(KV.workers.worker)) {
    const worker = store.get(key)
    if (!worker || now - Date.parse(worker.heartbeatAt) <= staleMs) continue
    for (const { ticketId } of ownedTickets(store, worker.id)) {
      store.atomic(() => {
        const current = ownerOf(store, ticketId)
        if (!current || current.workerId !== worker.id) return
        store.delete(KV.workers.owner(ticketId))
        const ticket = store.tickets.get(ticketId)
        const running = ticket && liveTicket(ticket) ? runningAssignment(ticket) : undefined
        if (ticket && running && running.id === current.assignmentId) engine.assignmentInterrupted(ticketId, running.id)
        else if (ticket && liveTicket(ticket) && latestAssignment(ticket)?.state === 'pending') requeue?.(ticketId, latestAssignment(ticket)!.id)
      })
    }
    store.delete(key)
    recovered.push(worker.id)
  }
  return recovered
}
