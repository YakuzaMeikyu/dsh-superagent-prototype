import { KV } from '../kv.ts'
import type { Store } from '../app/store.ts'
import type { EngineForExecutor } from '../core/index.ts'
import { latestAssignment, liveTicket, runningAssignment } from '../core/index.ts'
import type { Role } from '../deployment.ts'

export const WORKER_HEARTBEAT_MS = 5000
export const WORKER_STALE_MS = 5 * 60_000
export const CONTROL_STALE_MS = 60_000
type PoolStore = Pick<Store, 'get' | 'set' | 'delete' | 'keys' | 'tickets' | 'atomic'>
type Owner = { workerId: string; assignmentId: string; at: string }

export const ownerOf = (store: Pick<Store, 'get'>, ticketId: string): Owner | undefined => store.get(KV.workers.owner(ticketId))
export const workerRecord = (store: Pick<Store, 'get'>, workerId: string) => store.get(KV.workers.worker(workerId))
export const controlRecord = (store: Pick<Store, 'get'>) => store.get(KV.workers.control)

export function heartbeatWorker(store: Pick<Store, 'set'>, workerId: string, startedAt: string, at = new Date().toISOString()): void {
  store.set(KV.workers.worker(workerId), { id: workerId, startedAt, heartbeatAt: at, pid: process.pid })
}
export function heartbeatControl(store: Pick<Store, 'set'>, role: Role, at = new Date().toISOString()): void {
  store.set(KV.workers.control, { role, at, pid: process.pid })
}
export function freshWorkers(store: Pick<Store, 'get' | 'keys'>, now = Date.now(), staleMs = WORKER_STALE_MS) {
  return store.keys(KV.workers.worker).flatMap(key => {
    const record = store.get(key)
    return record && now - Date.parse(record.heartbeatAt) <= staleMs ? [record] : []
  }).sort((a, b) => a.id.localeCompare(b.id))
}
export const poolMaxWorkers = (store: Pick<Store, 'get' | 'keys'>, maxWorkers: number, now = Date.now()): number =>
  maxWorkers * Math.max(1, freshWorkers(store, now).length)
export function controlIsFresh(store: Pick<Store, 'get'>, role: Role, now = Date.now(), staleMs = CONTROL_STALE_MS): boolean {
  const record = controlRecord(store)
  return !!record && record.role === role && now - Date.parse(record.at) <= staleMs
}
export function claimOwner(store: Pick<Store, 'get' | 'set' | 'atomic'>, ticketId: string, workerId: string, assignmentId: string,
  at = new Date().toISOString()): boolean {
  return store.atomic(() => {
    const current = ownerOf(store, ticketId)
    if (current && current.workerId !== workerId) return false
    if (!current || current.assignmentId !== assignmentId) store.set(KV.workers.owner(ticketId), { workerId, assignmentId, at })
    return true
  })
}
export function releaseOwner(store: Pick<Store, 'get' | 'delete' | 'atomic'>, ticketId: string, workerId?: string): void {
  store.atomic(() => {
    const current = ownerOf(store, ticketId)
    if (current && (workerId === undefined || current.workerId === workerId)) store.delete(KV.workers.owner(ticketId))
  })
}
export function ownedTickets(store: Pick<Store, 'get' | 'keys'>, workerId: string): { ticketId: string; owner: Owner }[] {
  return store.keys(KV.workers.owner).flatMap(key => {
    const owner = store.get(key)
    return owner?.workerId === workerId ? [{ ticketId: key.slice(KV.workers.owner.prefix.length), owner }] : []
  })
}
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
