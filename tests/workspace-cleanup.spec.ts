import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceId, WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'
import type { Ticket } from '../src/core/index.ts'
import {
  WORKSPACE_CLEANUP_AFTER_MS, WORKSPACE_CLEANUP_SWEEP_MS, cleanWorkspaceDirectory, cleanupInactiveWorkspaces,
  endedTicketWorkspaces, workspaceCleanupDue, workspaceDirectoryIn,
} from '../src/executor/workspaces.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-28T00:00:00Z')
const exec = promisify(execFile)
const ticket = (id: string, options: { endedAt?: string; outcome?: 'completed' | 'stopped' | 'dropped'; name?: string; directory?: string; follows?: Ticket['follows'] } = {}): Ticket => ({
  id,
  execution: { name: options.name ?? `work-${id}`, directory: options.directory ?? `/root/work/work-${id}`, assignment: '' },
  ended: options.endedAt ? { at: options.endedAt, by: 'executor', outcome: options.outcome ?? 'completed' } : undefined,
  follows: options.follows,
} as Ticket)

const directories: string[] = []
const temporary = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'workspace-cleanup-'))
  directories.push(directory)
  return directory
}
const git = async (cwd: string, args: string[]): Promise<string> => {
  const { stdout } = await exec('git', args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  return stdout.trim()
}
const repo = async (): Promise<{ root: string; main: string }> => {
  const directory = await temporary()
  const main = join(directory, 'repo')
  await mkdir(main)
  await git(main, ['init', '--quiet', '--initial-branch=main'])
  await git(main, ['config', 'user.email', 'test@example.com'])
  await git(main, ['config', 'user.name', 'Test'])
  await writeFile(join(main, 'readme.txt'), 'initial\n')
  await git(main, ['add', 'readme.txt'])
  await git(main, ['commit', '--quiet', '-m', 'initial'])
  return { root: directory, main }
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('inactive workspace selection', () => {
  it('selects workspaces of ended Tickets past the retention window, skipping open, stopped, and open pull request ones', () => {
    const old = new Date(NOW - WORKSPACE_CLEANUP_AFTER_MS - 1).toISOString()
    const boundary = new Date(NOW - WORKSPACE_CLEANUP_AFTER_MS).toISOString()
    const recent = new Date(NOW - WORKSPACE_CLEANUP_AFTER_MS + 1).toISOString()
    const selected = endedTicketWorkspaces([
      ticket('open'),
      ticket('recent', { endedAt: recent }),
      ticket('old', { endedAt: old }),
      ticket('boundary', { endedAt: boundary }),
      ticket('stopped', { endedAt: old, outcome: 'stopped' }),
      ticket('pending-pr', { endedAt: old, follows: [{ thread: 'github:1', own: true }] }),
      ticket('closed-pr', { endedAt: old, follows: [{ thread: 'github:2', own: true, closed: { at: old, outcome: 'merged' } }] }),
      ticket('context-pr', { endedAt: old, follows: [{ thread: 'github:3', own: false }] }),
      { ...ticket('no-execution', { endedAt: old }), execution: undefined },
      { ...ticket('bad-date', { endedAt: 'not a date' }) },
    ], NOW)
    expect(selected.map(item => item.ticketId)).toEqual(['old', 'boundary', 'closed-pr', 'context-pr'])
    expect(selected[0]).toEqual({ ticketId: 'old', name: 'work-old', directory: '/root/work/work-old' })
  })

  it('accepts only a Ticket directory directly under the execution root with its own name', () => {
    expect(workspaceDirectoryIn('/root/work', { name: 'work-a', directory: '/root/work/work-a' })).toBe('/root/work/work-a')
    expect(workspaceDirectoryIn('/root/work', { name: 'work-a', directory: '/root/work/other' })).toBeUndefined()
    expect(workspaceDirectoryIn('/root/work', { name: 'work-a', directory: '/root/outside/work-a' })).toBeUndefined()
    expect(workspaceDirectoryIn('/root/work', { name: '../work-a', directory: '/root/work-a' })).toBeUndefined()
  })

  it('runs once every two days per process', () => {
    expect(WORKSPACE_CLEANUP_SWEEP_MS).toBe(2 * DAY)
    expect(workspaceCleanupDue(undefined, NOW)).toBe(true)
    expect(workspaceCleanupDue(NOW - 2 * DAY + 1, NOW)).toBe(false)
    expect(workspaceCleanupDue(NOW - 2 * DAY, NOW)).toBe(true)
  })
})

describe('workspace registration cleanup', () => {
  const workspace = (id: string, path: string) => ({ id: id as WorkspaceId, path })
  const registry = (workspaces: { id: string; path: string }[]) => {
    const list = [...workspaces]
    return {
      list: () => [...list],
      delete: vi.fn(async (id: WorkspaceId) => {
        const at = list.findIndex(item => item.id === String(id))
        if (at < 0) return false
        list.splice(at, 1)
        return true
      }),
    } as unknown as Pick<WorkspaceRegistry, 'list' | 'delete'> & { delete: ReturnType<typeof vi.fn> }
  }

  it('removes directories of inactive Tickets and their registrations, keeping kept directories and unrelated registrations', async () => {
    const old = new Date(NOW - 2 * DAY).toISOString()
    const tickets = [
      ticket('removed', { endedAt: old, name: 'a', directory: '/root/work/a' }),
      ticket('absent', { endedAt: old, name: 'b', directory: '/root/work/b' }),
      ticket('kept', { endedAt: old, name: 'c', directory: '/root/work/c' }),
      ticket('open', { name: 'd', directory: '/root/work/d' }),
    ]
    const store = registry([
      workspace('a-id', '/root/work/a'), workspace('b-id', '/root/work/b'), workspace('c-id', '/root/work/c'),
      workspace('d-id', '/root/work/d'), workspace('other', '/root/other'),
    ])
    const removeDirectory = vi.fn(async (directory: string) => directory.endsWith('/a') ? 'removed' as const : directory.endsWith('/b') ? 'absent' as const : 'kept' as const)
    const result = await cleanupInactiveWorkspaces({ registry: store, tickets, now: NOW, root: '/root/work', removeDirectory })
    expect(removeDirectory.mock.calls.map(([directory]) => directory)).toEqual(['/root/work/a', '/root/work/b', '/root/work/c'])
    expect(result).toEqual({ removed: ['removed'], absent: ['absent'], kept: ['kept'], registrations: ['a-id', 'b-id'] })
    expect(store.list().map(item => item.id)).toEqual(['c-id', 'd-id', 'other'])
  })

  it('skips work unless the directory matches the root', async () => {
    const old = new Date(NOW - 2 * DAY).toISOString()
    const store = registry([workspace('outside', '/elsewhere/a')])
    const removeDirectory = vi.fn(async () => 'removed' as const)
    const result = await cleanupInactiveWorkspaces({ registry: store, tickets: [ticket('outside', { endedAt: old, name: 'a', directory: '/elsewhere/a' })],
      now: NOW, root: '/root/work', removeDirectory })
    expect(removeDirectory).not.toHaveBeenCalled()
    expect(result).toEqual({ removed: [], absent: [], kept: [], registrations: [] })
    expect(store.list()).toHaveLength(1)
  })
})

describe('workspace directory cleanup', () => {
  it('removes a clean worktree whose branch is retained and deletes its local branch, leaving it ready to prepare again', async () => {
    const { root, main } = await repo()
    const worktree = join(root, 'worktree')
    await git(main, ['worktree', 'add', '--quiet', '-b', 'agent/test', worktree, 'HEAD'])
    expect(await cleanWorkspaceDirectory(worktree)).toBe('removed')
    await expect(readFile(join(worktree, 'readme.txt'))).rejects.toThrow()
    expect((await git(main, ['worktree', 'list', '--porcelain']))).not.toContain(worktree)
    expect(await git(main, ['branch', '--list', 'agent/test'])).toBe('')
    await git(main, ['worktree', 'add', '--quiet', '-b', 'agent/test', worktree, 'HEAD'])
    expect(await readFile(join(worktree, 'readme.txt'), 'utf8')).toBe('initial\n')
  })

  it('keeps a worktree with uncommitted or untracked changes', async () => {
    const { root, main } = await repo()
    const worktree = join(root, 'worktree')
    await git(main, ['worktree', 'add', '--quiet', '-b', 'agent/test', worktree, 'HEAD'])
    await writeFile(join(worktree, 'new.txt'), 'pending\n')
    expect(await cleanWorkspaceDirectory(worktree)).toBe('kept')
    expect(await readFile(join(worktree, 'new.txt'), 'utf8')).toBe('pending\n')
  })

  it('keeps a worktree whose commits are not retained by main, a remote branch, or an imported pull request ref', async () => {
    const { root, main } = await repo()
    const worktree = join(root, 'worktree')
    await git(main, ['worktree', 'add', '--quiet', '-b', 'agent/test', worktree, 'HEAD'])
    await writeFile(join(worktree, 'work.txt'), 'work\n')
    await git(worktree, ['add', 'work.txt'])
    await git(worktree, ['commit', '--quiet', '-m', 'work'])
    expect(await cleanWorkspaceDirectory(worktree)).toBe('kept')
    await git(main, ['update-ref', 'refs/remotes/origin/agent/test', await git(worktree, ['rev-parse', 'HEAD'])])
    expect(await cleanWorkspaceDirectory(worktree)).toBe('removed')
  })

  it('removes a plain directory, reports an absent one, and keeps a detached worktree', async () => {
    const { root, main } = await repo()
    const plain = join(root, 'plain')
    await mkdir(plain)
    await writeFile(join(plain, 'file.txt'), 'x\n')
    expect(await cleanWorkspaceDirectory(plain)).toBe('removed')
    expect(await cleanWorkspaceDirectory(plain)).toBe('absent')
    const worktree = join(root, 'detached')
    await git(main, ['worktree', 'add', '--quiet', '--detach', worktree, 'HEAD'])
    expect(await cleanWorkspaceDirectory(worktree)).toBe('kept')
  })
})
