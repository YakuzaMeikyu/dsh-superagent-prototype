/** Shared-store worker-pool coordination: heartbeats, ticket ownership, and recovery of stalled workers. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Store } from '../src/app/store.ts'
import type { Ticket } from '../src/core/index.ts'
import {
  CONTROL_STALE_MS, WORKER_STALE_MS, claimOwner, controlIsFresh, controlRecord, freshWorkers, heartbeatControl, heartbeatWorker,
  ownedTickets, ownerOf, poolMaxWorkers, recoverStaleWorkers, releaseOwner, workerRecord,
} from '../src/executor/worker-pool.ts'

let directory: string
let store: Store
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'worker-pool-'))
  store = new Store(join(directory, 'orchestrator.sqlite'))
})
afterEach(() => { store.close(); rmSync(directory, { recursive: true, force: true }) })

const ticket = (id: string, assignmentId: string, state: 'pending' | 'running' = 'running'): Ticket => ({
  id, title: id, createdAt: '2026-09-09T00:00:00.000Z', updatedAt: '2026-09-09T00:00:00.000Z',
  assignments: [{ id: assignmentId, state, createdAt: '2026-09-09T00:00:00.000Z' } as Ticket['assignments'][number]],
} as Ticket)

it('keeps a worker and control heartbeat fresh until it goes stale', () => {
  const at = Date.parse('2026-09-09T00:00:00Z')
  heartbeatControl(store, 'control', new Date(at).toISOString())
  heartbeatWorker(store, 'w1', new Date(at).toISOString(), new Date(at + 1000).toISOString())
  expect(controlRecord(store)).toMatchObject({ role: 'control', at: new Date(at).toISOString() })
  expect(controlIsFresh(store, 'control', at + CONTROL_STALE_MS, CONTROL_STALE_MS)).toBe(true)
  expect(controlIsFresh(store, 'control', at + CONTROL_STALE_MS + 1, CONTROL_STALE_MS)).toBe(false)
  expect(controlIsFresh(store, 'all', at)).toBe(false)
  expect(workerRecord(store, 'w1')).toMatchObject({ id: 'w1', startedAt: new Date(at).toISOString(), heartbeatAt: new Date(at + 1000).toISOString() })
  expect(freshWorkers(store, at + WORKER_STALE_MS, WORKER_STALE_MS).map(worker => worker.id)).toEqual(['w1'])
  expect(freshWorkers(store, at + 1000 + WORKER_STALE_MS + 1, WORKER_STALE_MS)).toEqual([])
})

it('assigns a ticket to one worker, updates its Assignment, and releases only its owner', () => {
  expect(claimOwner(store, 't1', 'w1', 'a1')).toBe(true)
  expect(ownerOf(store, 't1')).toMatchObject({ workerId: 'w1', assignmentId: 'a1' })
  expect(claimOwner(store, 't1', 'w2', 'a2')).toBe(false)
  expect(claimOwner(store, 't1', 'w1', 'a2')).toBe(true)
  expect(ownedTickets(store, 'w1').map(item => [item.ticketId, item.owner.assignmentId])).toEqual([['t1', 'a2']])
  expect(ownedTickets(store, 'w2')).toEqual([])
  releaseOwner(store, 't1', 'w2')
  expect(ownerOf(store, 't1')).toMatchObject({ workerId: 'w1' })
  releaseOwner(store, 't1', 'w1')
  expect(ownerOf(store, 't1')).toBeUndefined()
})

it('recovers the tickets of stalled workers, leaving fresh workers untouched', () => {
  const now = Date.parse('2026-09-09T01:00:00Z')
  heartbeatWorker(store, 'stalled', new Date(now - WORKER_STALE_MS - 1).toISOString(), new Date(now - WORKER_STALE_MS - 1).toISOString())
  heartbeatWorker(store, 'fresh', new Date(now).toISOString(), new Date(now).toISOString())
  store.tickets.save(ticket('t1', 'a1'))
  store.tickets.save(ticket('t2', 'a2'))
  store.tickets.save(ticket('t3', 'a3', 'pending'))
  claimOwner(store, 't1', 'stalled', 'a1')
  claimOwner(store, 't2', 'fresh', 'a2')
  claimOwner(store, 't3', 'stalled', 'a3')
  const engine = { assignmentInterrupted: vi.fn() }
  const requeue = vi.fn()
  expect(recoverStaleWorkers(store, engine, now, WORKER_STALE_MS, requeue)).toEqual(['stalled'])
  expect(engine.assignmentInterrupted).toHaveBeenCalledWith('t1', 'a1')
  expect(engine.assignmentInterrupted).toHaveBeenCalledTimes(1)
  expect(requeue).toHaveBeenCalledWith('t3', 'a3')
  expect(ownerOf(store, 't1')).toBeUndefined()
  expect(ownerOf(store, 't2')).toMatchObject({ workerId: 'fresh' })
  expect(ownerOf(store, 't3')).toBeUndefined()
  expect(workerRecord(store, 'stalled')).toBeUndefined()
  expect(workerRecord(store, 'fresh')).toBeDefined()
})

it('shows one process capacity when no worker is fresh and one limit per fresh worker otherwise', () => {
  const now = Date.parse('2026-09-09T01:00:00Z')
  expect(poolMaxWorkers(store, 3, now)).toBe(3)
  heartbeatWorker(store, 'w1', new Date(now).toISOString(), new Date(now).toISOString())
  heartbeatWorker(store, 'w2', new Date(now).toISOString(), new Date(now).toISOString())
  expect(poolMaxWorkers(store, 3, now)).toBe(6)
  expect(poolMaxWorkers(store, 3, now + WORKER_STALE_MS + 1)).toBe(3)
})
