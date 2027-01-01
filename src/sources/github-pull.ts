import { z } from 'zod'
import { key, liveTicket, type Follow, type OutboundMessage, type ThreadFact, type Ticket, type Trigger } from '../core/index.ts'
import type { Deployment } from '../deployment.ts'
import { sameName } from '../infra/text.ts'
import type { SourceContext } from './host.ts'
import { githubPage, githubThreadId, githubThreadKey, parseGithubThreadKey, SOURCE, UserSchema } from './github-trigger.ts'

export const PullSchema = z.looseObject({
  title: z.string().optional(), state: z.string(), html_url: z.string(), user: UserSchema,
  body: z.string().nullish(), created_at: z.string().optional(),
  merged: z.boolean().optional(), merged_at: z.string().nullish(), closed_at: z.string().nullish(), auto_merge: z.unknown().optional(),
  head: z.looseObject({ sha: z.string(), ref: z.string(), repo: z.looseObject({ full_name: z.string() }).nullish() }),
})
export type Pull = z.infer<typeof PullSchema> & { number: number }
export interface PullKey { repository: string; number: number }
export const readPull = async (ctx: SourceContext, repository: string, number: number, signal?: AbortSignal): Promise<Pull> =>
  ({ ...await ctx.commands.forRepository(repository).withSignal(signal).api(PullSchema, `pulls/${number}`), number })
const pullKey = (thread: string): PullKey | undefined => {
  const ref = parseGithubThreadKey(thread)
  return ref?.number === undefined ? undefined : { repository: ref.repository, number: ref.number }
}
export const pullsOf = (ticket: Pick<Ticket, 'follows'>, open = false): PullKey[] =>
  (ticket.follows ?? []).filter(item => !open || !item.closed).flatMap(item => pullKey(item.thread) ?? [])
export const pullOf = (ticket: Pick<Ticket, 'follows'>): PullKey | undefined => pullsOf(ticket, true).at(-1) ?? pullsOf(ticket).at(-1)
export const ticketRepository = (store: { tickets: { get(id: string): Ticket | undefined }; triggers: { get(id: string): Trigger | undefined } }, ticketId: string): string | undefined => {
  const ticket = store.tickets.get(ticketId)
  if (!ticket) return undefined
  const origin = store.triggers.get(ticket.origin.triggerId)
  if (origin?.source === SOURCE && typeof origin.meta.repository === 'string') return origin.meta.repository
  return pullsOf(ticket, true)[0]?.repository ?? pullsOf(ticket)[0]?.repository
}
export const agentPull = (pr: { user: { login: string }; head?: { repo?: { full_name: string } | null } | null }, deployment: Pick<Deployment, 'github' | 'repositories'>): boolean =>
  sameName(pr.user.login, deployment.github.login) && deployment.repositories.some(repository => sameName(pr.head?.repo?.full_name ?? '', repository))
export const ticketBranch = (ticket: Pick<Ticket, 'execution'>, ref: string): boolean =>
  !!ticket.execution?.name && ref.split('/').at(-1) === ticket.execution.name
const AUTO_MERGE_ON: ThreadFact = { label: { zh: '自动合并', en: 'Auto-merge' }, value: { zh: '已开启', en: 'on' } }
export function pullRefusal(ctx: SourceContext, ticketId: string, repository: string, pr: Pull): string | undefined {
  const ticket = ctx.tickets.get(ticketId)
  if (!ticket || !liveTicket(ticket)) return 'Ticket ended because its PR was closed'
  const source = ctx.triggers.get(ticket.origin.triggerId)
  const started = source?.source === SOURCE && source.meta.isPr === true && source.meta.number === pr.number
    && typeof source.meta.repository === 'string' && sameName(source.meta.repository, repository)
  const opened = agentPull(pr, ctx.deployment) && ticketBranch(ticket, pr.head.ref)
  if (!started && !opened) {
    const { login } = ctx.deployment.github
    return `PR does not belong to this ticket: use the source PR or a PR by ${login} from a branch whose last path segment is DSH_SUPERAGENT_NAME; omit pr_number when no PR exists`
  }
  const owner = ctx.tickets.open().find(item => pullsOf(item, true).some(ref => ref.number === pr.number && sameName(ref.repository, repository)))
  if (owner && owner.id !== ticketId) return 'PR already belongs to another active ticket'
  return undefined
}
export function claimPull(ctx: SourceContext, ticketId: string, repository: string, pr: Pull): string | undefined {
  const refused = pullRefusal(ctx, ticketId, repository, pr)
  if (refused) return refused
  const ticket = ctx.tickets.get(ticketId)!
  const opened = agentPull(pr, ctx.deployment) && ticketBranch(ticket, pr.head.ref)
  const follow = ticket.follows?.find(item => item.thread === githubThreadKey(repository, pr.number))
  if (pr.state === 'open' && (!follow || follow.closed || (opened && !follow.own))) bind(ctx, ticketId, repository, pr, opened)
  return undefined
}
export async function observePull(ctx: SourceContext, repository: string, pr: Pull): Promise<boolean> {
  const ended = pr.state === 'closed' || !!pr.merged
  const thread = githubThreadKey(repository, pr.number)
  if (ended) closePull(ctx, repository, pr)
  else {
    const candidates = agentPull(pr, ctx.deployment) ? ctx.tickets.open().filter(ticket => ticketBranch(ticket, pr.head.ref)) : []
    const ticket = candidates.length === 1 ? candidates[0]! : undefined
    const reopened = ticket?.follows?.some(item => item.thread === thread && item.closed)
    if (ticket && (reopened || pullsOf(ticket, true).every(ref => ref.number === pr.number && sameName(ref.repository, repository)))) claimPull(ctx, ticket.id, repository, pr)
  }
  ctx.threads.describe(thread, { facts: { autoMerge: !ended && pr.auto_merge != null ? AUTO_MERGE_ON : null } })
  return ended
}
function bind(ctx: SourceContext, ticketId: string, repository: string, pr: Pull, own: boolean): void {
  ctx.atomic(() => {
    ctx.tickets.bindThread(ticketId, { source: SOURCE, id: githubThreadId(repository, pr.number) }, own)
    ctx.threads.patch(githubThreadKey(repository, pr.number), { repository, number: pr.number, isPr: true, url: pr.html_url, prAuthor: pr.user.login })
  })
}
function closePull(ctx: SourceContext, repository: string, pr: Pull): void {
  const thread = githubThreadKey(repository, pr.number)
  if (!ctx.tickets.open().some(ticket => pullsOf(ticket, true).some(ref => ref.number === pr.number && sameName(ref.repository, repository)))) return
  const at = pr.merged_at ?? pr.closed_at ?? new Date().toISOString()
  ctx.tickets.threadClosed({ source: SOURCE, id: githubThreadId(repository, pr.number) }, pr.merged ? 'merged' : 'closed', at)
}
export function pullEndNotices(ticket: Ticket, request: string): OutboundMessage[] {
  const outcome = ticket.ended?.outcome
  const follows = (ticket.follows ?? []).filter(item => item.closed && pullKey(item.thread) !== undefined)
  const latest = (items: Follow[]) => items.sort((a, b) => b.closed!.at.localeCompare(a.closed!.at))[0]
  const follow = latest(follows.filter(item => item.own)) ?? latest(follows)
  if ((outcome !== 'merged' && outcome !== 'closed') || !follow) return []
  const { repository, number } = pullKey(follow.thread)!
  const url = githubPage(repository, number, true)
  const chinese = /\p{Script=Han}/u.test(request) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(request)
  const text = chinese
    ? outcome === 'merged' ? `[PR #${number}](${url}) 已合并。` : `[PR #${number}](${url}) 已关闭，未合并。`
    : outcome === 'merged' ? `[PR #${number}](${url}) has merged.` : `[PR #${number}](${url}) was closed without merging.`
  return ticket.channels.filter(channel => channel.source !== SOURCE).map(channel => ({
    id: key('pr-terminal', repository, String(number), channel.source, JSON.stringify(channel.address), outcome), channel, text, kind: 'notice', ticketId: ticket.id }))
}
