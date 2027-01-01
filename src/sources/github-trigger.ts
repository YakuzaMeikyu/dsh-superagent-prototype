import { z } from 'zod'
import { key, type ChannelRef, type Trigger } from '../core/index.ts'
import { escapeRegExp, sameName } from '../infra/text.ts'

export const SOURCE = 'github'
export const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
export const githubThreadId = (repository: string, number: number): string => `${repository}:${number}`
export const githubCiThreadId = (repository: string, branch: string): string => `${repository}:ci:${branch}`
export const githubThreadKey = (repository: string, number: number): string => `${SOURCE}:${githubThreadId(repository, number)}`
export const githubCiThreadKey = (repository: string, branch: string): string => `${SOURCE}:${githubCiThreadId(repository, branch)}`
export interface GithubThreadRef { repository: string; number?: number; branch?: string }
export function parseGithubThreadId(id: string): GithubThreadRef | undefined {
  const at = id.indexOf(':')
  if (at < 1) return undefined
  const repository = id.slice(0, at)
  if (!REPOSITORY_PATTERN.test(repository)) return undefined
  const rest = id.slice(at + 1)
  if (/^\d+$/.test(rest)) return { repository, number: Number(rest) }
  if (rest.startsWith('ci:') && rest.length > 3) return { repository, branch: rest.slice(3) }
  return undefined
}
export const parseGithubThreadKey = (thread: string): GithubThreadRef | undefined =>
  thread.startsWith(`${SOURCE}:`) ? parseGithubThreadId(thread.slice(SOURCE.length + 1)) : undefined
export const triggerRepository = (trigger: Trigger | undefined, repositories: readonly string[]): string | undefined => {
  const repository = trigger?.source === SOURCE && typeof trigger.meta.repository === 'string' ? trigger.meta.repository : undefined
  return repository === undefined ? undefined : repositories.find(item => sameName(item, repository))
}
export const githubChannel = (repository: string, number: number, url?: string): ChannelRef =>
  ({ source: SOURCE, thread: githubThreadKey(repository, number), address: { repository, number: String(number), ...(url ? { url } : {}) } })
export const githubPage = (repository: string, number: number, pr = false): string =>
  `https://github.com/${repository}/${pr ? 'pull' : 'issues'}/${number}`
export function githubAddress(url: string, repository: string): { number: number; pr: boolean; discussion?: number } | undefined {
  const address = /^https:\/\/(?:api\.github\.com\/repos|github\.com)\/([^/]+\/[^/]+)\/(issues|pulls?)\/(\d+)\/?(?:#discussion_r(\d+)|#[\w-]*)?$/i
  const match = address.exec(url)
  if (!match || !sameName(match[1]!, repository)) return undefined
  return { number: Number(match[3]), pr: match[2]!.toLowerCase() !== 'issues', ...match[4] ? { discussion: Number(match[4]) } : {} }
}
export const UserSchema = z.looseObject({ login: z.string(), type: z.string().optional() }).nullable()
  .transform(user => user ?? { login: 'ghost', type: 'User' })
export const CommentSchema = z.looseObject({
  id: z.number(), body: z.string().nullish(), user: UserSchema, html_url: z.string().nullish(),
  created_at: z.string().nullish(), updated_at: z.string().nullish(), submitted_at: z.string().nullish(),
  state: z.string().nullish(), commit_id: z.string().nullish(),
  path: z.string().nullish(), line: z.number().nullish(), original_line: z.number().nullish(), diff_hunk: z.string().nullish(),
  in_reply_to_id: z.number().nullish(),
})
export type GithubComment = z.infer<typeof CommentSchema>
export const IssueSchema = CommentSchema.extend({
  number: z.number(), title: z.string(), state: z.string(), created_at: z.string(), html_url: z.string(),
  pull_request: z.looseObject({ url: z.string() }).nullish(),
})
export type GithubIssue = z.infer<typeof IssueSchema>
type Opened = Pick<GithubIssue, 'number' | 'title' | 'body' | 'user' | 'created_at' | 'html_url'>
export interface PullRef { repository: string; number: number; isPr: boolean; url?: string; prAuthor?: string }
export const isHumanLogin = (user: { login: string; type?: string }): boolean =>
  !/\[bot\]$/.test(user.login) && (!user.type || user.type === 'User')
export function reviewPlace(comment: GithubComment): string {
  const line = comment.line ?? comment.original_line
  const hunk = (comment.diff_hunk ?? '').split('\n').slice(-3).join('\n')
  return [`${comment.path}${line != null ? `:${line}` : ''}`, hunk].filter(Boolean).join('\n')
}
function commentText(comment: GithubComment, kind: 'conversation' | 'inline' | 'review'): string {
  const decided = kind === 'review' && comment.state && comment.state !== 'COMMENTED'
  const decision = decided ? `${comment.state} review of commit ${comment.commit_id ?? 'unknown'}` : ''
  const place = kind === 'inline' && comment.path ? reviewPlace(comment) : ''
  return [decision, place, comment.body ?? ''].filter(Boolean).join('\n\n')
}
export const mentions = (text: string, login: string): boolean =>
  new RegExp(`(?:^|[^a-zA-Z0-9_@])@${escapeRegExp(login)}(?![a-zA-Z0-9_-])`, 'i').test(text)
const author = (user: { login: string; type?: string }, agent: string) =>
  ({ actor: { source: SOURCE, id: user.login }, human: isHumanLogin(user) && !sameName(user.login, agent) })
export function commentTrigger(comment: GithubComment, ref: PullRef, kind: 'conversation' | 'inline' | 'review', agent: string): Trigger {
  const at = comment.updated_at ?? comment.submitted_at ?? comment.created_at ?? new Date().toISOString()
  const version = comment.updated_at ?? comment.submitted_at ?? ''
  const id = key('github-comment', ref.repository, comment.html_url ?? String(ref.number), String(comment.id), version)
  return { id, source: SOURCE, threads: [{ source: SOURCE, id: githubThreadId(ref.repository, ref.number) }], ...author(comment.user, agent), at,
    text: commentText(comment, kind),
    ...(mentions(comment.body ?? '', agent) ? { addressed: 'mention' as const } : {}),
    channel: githubChannel(ref.repository, ref.number, comment.html_url ?? undefined),
    ...(comment.html_url ?? ref.url ? { url: comment.html_url ?? ref.url } : {}),
    meta: { repository: ref.repository, number: ref.number, isPr: ref.isPr, ...(ref.prAuthor ? { prAuthor: ref.prAuthor } : {}), commentId: comment.id, kind,
      ...comment.path ? { path: comment.path, line: comment.line ?? comment.original_line ?? null } : {},
      ...comment.in_reply_to_id ? { inReplyTo: comment.in_reply_to_id } : {} } }
}
export function issueTrigger(issue: Opened, agent: string, repository: string): Trigger {
  const body = issue.body ?? ''
  return { id: key('github-issue', repository, String(issue.number)), source: SOURCE,
    threads: [{ source: SOURCE, id: githubThreadId(repository, issue.number) }], ...author(issue.user, agent), at: issue.created_at,
    text: `${issue.title}\n\n${body}`,
    ...(mentions(body, agent) ? { addressed: 'mention' as const } : {}),
    channel: githubChannel(repository, issue.number, issue.html_url), url: issue.html_url, meta: { repository, number: issue.number, isPr: false, kind: 'issue' } }
}
export function pullTrigger(pull: Opened, agent: string, repository: string): Trigger {
  return { ...issueTrigger(pull, agent, repository), meta: { repository, number: pull.number, isPr: true, prAuthor: pull.user.login, kind: 'pull' } }
}
export function branchCiTrigger(repository: string, branch: string, sha: string, revision: number, summary: string, url: string): Trigger {
  return { id: key('github-ci', repository, `branch:${branch}`, String(revision)), source: SOURCE,
    threads: [{ source: SOURCE, id: githubCiThreadId(repository, branch) }], actor: { source: SOURCE, id: '' }, human: false, at: new Date().toISOString(),
    text: summary, url, meta: { repository, ci: true, branch, sha, revision } }
}
export function ciTrigger(repository: string, pr: { number: number; html_url: string; user: { login: string } }, revision: number, summary: string): Trigger {
  return { id: key('github-ci', repository, String(pr.number), String(revision)), source: SOURCE, threads: [{ source: SOURCE, id: githubThreadId(repository, pr.number) }],
    actor: { source: SOURCE, id: '' }, human: false, at: new Date().toISOString(),
    text: summary, channel: githubChannel(repository, pr.number), url: pr.html_url,
    meta: { repository, number: pr.number, isPr: true, prAuthor: pr.user.login, ci: true, revision } }
}
