/** Programmatic cleanup of inactive Ticket workspaces: checkout directories and their DeepSeek Harness Workspace registrations. */
import { execFile } from 'node:child_process'
import type { Stats } from 'node:fs'
import { lstat, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'
import type { Ticket } from '../core/index.ts'

const exec = promisify(execFile)
/** Maximum runtime for one local Git inspection or removal command. */
const GIT_TIMEOUT_MS = 60_000
/** How long an ended Ticket keeps its workspace after its Session archive window: one day. */
export const WORKSPACE_CLEANUP_AFTER_MS = 24 * 60 * 60 * 1000
/** How often a process removes inactive Ticket workspaces, after its Session archive sweep: two days. */
export const WORKSPACE_CLEANUP_SWEEP_MS = 2 * 24 * 60 * 60 * 1000

/** Whether a process whose last workspace cleanup was `last` runs one at `now`. */
export const workspaceCleanupDue = (last: number | undefined, now: number): boolean =>
  last === undefined || now - last >= WORKSPACE_CLEANUP_SWEEP_MS

/** One inactive Ticket workspace selected for cleanup. */
export interface InactiveWorkspace {
  ticketId: string
  name: string
  directory: string
}

/** Outcome of cleaning one Ticket workspace directory. */
export type WorkspaceDirectoryCleanup = 'removed' | 'absent' | 'kept'

/** What a workspace cleanup sweep changed. */
export interface WorkspaceCleanupResult {
  /** Ticket IDs whose workspace directory was removed. */
  removed: string[]
  /** Ticket IDs whose workspace directory was already absent. */
  absent: string[]
  /** Ticket IDs whose workspace directory was kept because it has pending changes, a detached HEAD, or commits not retained elsewhere. */
  kept: string[]
  /** Workspace registration IDs deleted from the registry. */
  registrations: string[]
}

/**
 * Returns the workspaces of ended Tickets older than `afterMs` that are inactive: a person did not stop the Ticket
 * and it follows no open pull request of its own. Tickets that never prepared a workspace are omitted.
 */
export function endedTicketWorkspaces(tickets: readonly Ticket[], now: number, afterMs = WORKSPACE_CLEANUP_AFTER_MS): InactiveWorkspace[] {
  return tickets.flatMap(ticket => {
    if (!ticket.ended || !ticket.execution) return []
    if (ticket.ended.outcome === 'stopped') return []
    if (ticket.follows?.some(follow => follow.own && !follow.closed)) return []
    const ended = Date.parse(ticket.ended.at)
    return Number.isFinite(ended) && now - ended >= afterMs
      ? [{ ticketId: ticket.id, name: ticket.execution.name, directory: ticket.execution.directory }] : []
  })
}

/** Returns the absolute directory of `workspace` when it is exactly `<root>/<name>`, otherwise undefined. */
export function workspaceDirectoryIn(root: string, workspace: Pick<InactiveWorkspace, 'name' | 'directory'>): string | undefined {
  const base = resolve(root)
  const directory = resolve(workspace.directory)
  if (directory !== join(base, workspace.name) || !directory.startsWith(base + sep)) return undefined
  return directory
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  return stdout
}

type GitInspection =
  | { kind: 'plain' }
  | { kind: 'kept' }
  | { kind: 'repository' }
  | { kind: 'worktree'; branch: string; commonDir: string }

/**
 * Classifies a workspace directory: a plain directory, or a Git repository or worktree with no uncommitted changes
 * whose HEAD is contained in a remote-tracking branch, an imported pull-request ref, or the main branch.
 * Detached worktrees, worktrees on main/master, and Git commands that fail are kept.
 */
async function inspectWorkspace(directory: string): Promise<GitInspection> {
  let dotGit: Stats | undefined
  try { dotGit = await lstat(join(directory, '.git')) }
  catch (error) {
    if (isMissing(error)) return { kind: 'plain' }
    return { kind: 'kept' }
  }
  try {
    if ((await git(directory, ['status', '--porcelain', '--untracked-files=normal'])).trim()) return { kind: 'kept' }
    const head = (await git(directory, ['rev-parse', '--verify', 'HEAD'])).trim()
    const containing = (await git(directory, ['for-each-ref', '--format=%(refname)', '--contains', head])).split('\n').map(line => line.trim())
    const retained = containing.some(ref => ref.startsWith('refs/remotes/') || ref.startsWith('refs/dsh-superagent/')
      || ref === 'refs/heads/main' || ref === 'refs/heads/master')
    if (!retained) return { kind: 'kept' }
    if (!dotGit.isFile()) return { kind: 'repository' }
    const branch = (await git(directory, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim()
    if (!branch || branch === 'main' || branch === 'master') return { kind: 'kept' }
    const commonDir = (await git(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
    return { kind: 'worktree', branch, commonDir }
  } catch {
    return { kind: 'kept' }
  }
}

/**
 * Removes one inactive Ticket workspace directory. A Git repository is removed only when clean and retained; a worktree
 * is removed through Git and its local branch deleted, leaving the worktree metadata and branch name ready for a later
 * prepare command if the Ticket resumes. An existing directory is `removed`; an already absent one is `absent`.
 */
export async function cleanWorkspaceDirectory(directory: string): Promise<WorkspaceDirectoryCleanup> {
  try { await lstat(directory) }
  catch (error) { return isMissing(error) ? 'absent' : 'kept' }
  const state = await inspectWorkspace(directory)
  if (state.kind === 'kept') return 'kept'
  try {
    if (state.kind === 'worktree') {
      const cwd = dirname(state.commonDir)
      await git(cwd, ['--git-dir', state.commonDir, 'worktree', 'remove', '--force', directory])
      await git(cwd, ['--git-dir', state.commonDir, 'branch', '-D', state.branch]).catch(() => '')
    } else {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  } catch {
    return 'kept'
  }
  return 'removed'
}

/**
 * Removes the workspace directories of inactive ended Tickets and the DeepSeek Harness Workspace registrations that
 * point at them, after a Session archive sweep has run. A directory kept because of pending changes or unretained
 * commits, and registrations outside the selected Tickets, stay untouched.
 */
export async function cleanupInactiveWorkspaces(input: {
  registry: Pick<WorkspaceRegistry, 'list' | 'delete'>
  tickets: readonly Ticket[]
  now: number
  root: string
  removeDirectory?: (directory: string) => Promise<WorkspaceDirectoryCleanup>
  afterMs?: number
}): Promise<WorkspaceCleanupResult> {
  const { registry, tickets, now, root, removeDirectory = cleanWorkspaceDirectory, afterMs = WORKSPACE_CLEANUP_AFTER_MS } = input
  const result: WorkspaceCleanupResult = { removed: [], absent: [], kept: [], registrations: [] }
  const cleanedPaths = new Set<string>()
  for (const workspace of endedTicketWorkspaces(tickets, now, afterMs)) {
    const directory = workspaceDirectoryIn(root, workspace)
    if (!directory) continue
    const canonical = await realpath(directory).catch(() => directory)
    const outcome = await removeDirectory(directory)
    if (outcome === 'kept') { result.kept.push(workspace.ticketId); continue }
    if (outcome === 'removed') result.removed.push(workspace.ticketId)
    else result.absent.push(workspace.ticketId)
    cleanedPaths.add(directory)
    cleanedPaths.add(canonical)
  }
  if (!cleanedPaths.size) return result
  for (const workspace of registry.list()) {
    if (!cleanedPaths.has(workspace.path) && !cleanedPaths.has(resolve(workspace.path))) continue
    try {
      if (await registry.delete(workspace.id)) result.registrations.push(String(workspace.id))
    } catch {
      // A failed registration write is retried on a later sweep, when the absent directory is selected again.
    }
  }
  return result
}
