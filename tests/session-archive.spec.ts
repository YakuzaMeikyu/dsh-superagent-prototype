import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Ticket } from '../src/core/index.ts'
import { SESSION_ARCHIVE_AFTER_MS, archiveEndedWorkerSessions, endedWorkerSessions, unarchiveSession, workerSessionId } from '../src/executor/dsh.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-25T00:00:00Z')
const ticket = (id: string, endedAt?: string): Ticket => ({
  id, ended: endedAt ? { at: endedAt, by: 'human', outcome: 'completed' } : undefined,
} as Ticket)
const registry = (archived: string[] = [], fail: string[] = []) => {
  const ids = [...archived]
  return {
    get archivedSessionIds() { return ids as unknown as readonly SessionId[] },
    archiveSession: vi.fn(async (id: SessionId) => {
      if (fail.includes(String(id))) throw new Error('the Session is active')
      ids.push(String(id))
    }),
    unarchiveSession: vi.fn(async (id: SessionId) => {
      const at = ids.indexOf(String(id))
      if (at >= 0) ids.splice(at, 1)
    }),
  }
}

describe('session archival', () => {
  it('selects only worker Sessions of ended Tickets older than the retention window', () => {
    const old = new Date(NOW - SESSION_ARCHIVE_AFTER_MS - DAY).toISOString()
    const boundary = new Date(NOW - SESSION_ARCHIVE_AFTER_MS).toISOString()
    const recent = new Date(NOW - DAY).toISOString()
    expect(endedWorkerSessions([ticket('open'), ticket('recent', recent), ticket('old', old), ticket('boundary', boundary), ticket('bad', 'not a date')], NOW))
      .toEqual([workerSessionId('old'), workerSessionId('boundary')])
  })

  it('archives ended worker Sessions, skipping archived ones and leaving active or unknown ones for a later sweep', async () => {
    const old = new Date(NOW - SESSION_ARCHIVE_AFTER_MS - DAY).toISOString()
    const already = workerSessionId('already')
    const active = workerSessionId('active')
    const store = registry([already], [active])
    const done = await archiveEndedWorkerSessions(store, [ticket('done', old), ticket('already', old), ticket('active', old), ticket('open')], NOW)
    expect(done).toEqual([workerSessionId('done')])
    expect(store.archiveSession).toHaveBeenCalledWith(workerSessionId('done'))
    expect(store.archiveSession).toHaveBeenCalledWith(active)
    expect(store.archivedSessionIds).toEqual([already, workerSessionId('done')])
  })

  it('does not retry already archived Sessions', async () => {
    const old = new Date(NOW - SESSION_ARCHIVE_AFTER_MS - DAY).toISOString()
    const store = registry([workerSessionId('old')])
    expect(await archiveEndedWorkerSessions(store, [ticket('old', old)], NOW)).toEqual([])
    expect(store.archiveSession).not.toHaveBeenCalled()
  })

  it('unarchives only an archived Session before a resumed Ticket uses it', async () => {
    const id = workerSessionId('ticket')
    const archived = registry([id])
    expect(await unarchiveSession(archived, id)).toBe(true)
    expect(archived.unarchiveSession).toHaveBeenCalledWith(id)
    expect(archived.archivedSessionIds).toEqual([])
    expect(await unarchiveSession(archived, id)).toBe(false)
    expect(archived.unarchiveSession).toHaveBeenCalledTimes(1)
  })
})
