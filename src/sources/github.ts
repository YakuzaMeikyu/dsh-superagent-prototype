import type { Context } from '@deepseek-ai/cordis'
import { key, type Thread } from '../core/index.ts'
import { sameName } from '../infra/text.ts'
import { GithubAccountsSchema } from '../deployment.ts'
import { CliError, errorSummary, header, rateLimit, validItems, type Tally } from '../infra/commands.ts'
import { ciCounts, ciFact, ciFailures, ciSummary, githubThreadContext, pullChecks } from './github-read.ts'
import { branchCiTrigger, ciTrigger, commentTrigger, CommentSchema, githubAddress, githubCiThreadKey, githubThreadKey, issueTrigger, IssueSchema, parseGithubThreadId, pullTrigger, REPOSITORY_PATTERN, SOURCE, triggerRepository }
  from './github-trigger.ts'
import { githubLink, sendGithub } from './github-channel.ts'
import type { GithubComment, PullRef } from './github-trigger.ts'
import { observePull, pullsOf, PullSchema, type Pull } from './github-pull.ts'
import { health, sourceContext, type Health, type SourceContext } from './host.ts'
import { KV } from '../kv.ts'
import { cursorAt, pause, POLL_HORIZON_MS, pollThreads as pollEach } from './poll.ts'
import type { Localized, SourceKind } from './kind.ts'
import { z } from 'zod'

export { commentTrigger, type GithubComment } from './github-trigger.ts'
const NotificationSchema = z.looseObject({
  repository: z.looseObject({ full_name: z.string() }), subject: z.looseObject({ url: z.string().nullish() }),
})

const GithubConfigSchema = GithubAccountsSchema.extend({ pollSeconds: z.number().int().min(60).max(3600).default(60),
  failuresBeforeError: z.number().int().min(1).max(20).default(3),
  observeIssues: z.boolean().default(false), observePulls: z.boolean().default(false), observeComments: z.boolean().default(false),
  observeCi: z.boolean().default(false) }).strict()
export type GithubConfig = z.infer<typeof GithubConfigSchema>
const OBSERVED = { issues: 'observeIssues', pulls: 'observePulls', comments: 'observeComments', ci: 'observeCi' } as const
type Scope = keyof typeof OBSERVED
function scopeOf(meta: Record<string, unknown>): Scope | undefined {
  if (meta.ci === true) return typeof meta.branch === 'string' ? 'ci' : undefined
  if (meta.kind === 'issue') return 'issues'
  if (meta.kind === 'pull') return 'pulls'
  return meta.kind === 'conversation' || meta.kind === 'inline' || meta.kind === 'review' ? 'comments' : undefined
}
export const githubKind: SourceKind<GithubConfig> = {
  kind: SOURCE,
  title: { zh: 'GitHub', en: 'GitHub' },
  description: { zh: '智能体的 GitHub 账号；接收监听的仓库里发给它的通知、已订阅 Issue 与 PR 的讨论、CI 状态变化和 PR 合并关闭。', en: 'The agent\'s GitHub accounts; receives notifications to it in the watched repositories, discussion on subscribed Issues and PRs, CI changes, and PR merge or close.' },
  schema: GithubConfigSchema,
  fields: [
    { key: 'repositories', type: 'rows', label: { zh: '监听的仓库', en: 'Repositories' },
      hint: { zh: '每行一个 owner/name。这个来源接收这些仓库的通知和讨论；保存时检查智能体账号能否推送到每个仓库，然后重启 dsh-superagent。', en: 'One owner/name per row. This Source receives notifications and discussion from these repositories; saving checks that the agent account can push to each of them, then restarts dsh-superagent.' },
      columns: [{ key: 'id', type: 'text', label: { zh: '仓库', en: 'Repository' }, pattern: '[A-Za-z0-9_.\\-]+/[A-Za-z0-9_.\\-]+', editable: true }] },
    { key: 'cli', type: 'text', label: { zh: '智能体的 GitHub CLI', en: 'Agent GitHub CLI' },
      hint: { zh: '命令名或绝对路径，通常是用 GH_CONFIG_DIR 登录智能体账号的 gh 包装脚本。智能体以它登录的账号行事，执行器以 gh 调用它。保存时检查它登录的账号能否推送到所有监听的仓库，然后重启 dsh-superagent。', en: 'A command name or absolute path, usually a gh wrapper signed in to the agent account through GH_CONFIG_DIR. The agent acts as the account it is signed in to, and the Executor calls it as gh. Saving checks that this account can push to every watched repository, then restarts dsh-superagent.' } },
    { key: 'pollSeconds', type: 'number', advanced: true, min: 60, max: 3600, label: { zh: '轮询间隔 / 秒', en: 'Polling interval / seconds' }, hint: { zh: 'GitHub 要求更长间隔时以 GitHub 为准。', en: 'A longer interval requested by GitHub wins.' } },
    { key: 'failuresBeforeError', type: 'number', advanced: true, min: 1, max: 20, label: { zh: '连续失败几次后报告异常', en: 'Failed polls before reporting an error' }, hint: { zh: '单次网络中断会在下一次轮询时自动重试，不必报告。', en: 'A single network interruption is retried on the next poll and need not be reported.' } },
    { key: 'observeIssues', type: 'switch', label: { zh: '接收仓库里的新 Issue', en: 'Receive new Issues in the repositories' },
      hint: { zh: '打开后，没有 @ 智能体的新 Issue 也会收到，由策略的接收表决定是否成为候选。从打开的时候开始，不读以前的。', en: 'New Issues that do not mention the agent are received too, and the Policy\'s admission table decides whether they become candidates. Starts when switched on; earlier ones are not read.' } },
    { key: 'observePulls', type: 'switch', label: { zh: '接收仓库里的新 PR', en: 'Receive new pull requests in the repositories' },
      hint: { zh: '打开后，没有 @ 智能体的新 PR 也会收到，由策略的接收表决定是否成为候选。', en: 'New pull requests that do not mention the agent are received too, and the Policy\'s admission table decides whether they become candidates.' } },
    { key: 'observeComments', type: 'switch', label: { zh: '接收仓库里的评论', en: 'Receive comments in the repositories' },
      hint: { zh: '打开后，Issue 和 PR 上没有 @ 智能体的评论和代码评论也会收到，由策略的接收表决定是否成为候选。', en: 'Comments and review comments on Issues and PRs that do not mention the agent are received too, and the Policy\'s admission table decides whether they become candidates.' } },
    { key: 'observeCi', type: 'switch', label: { zh: '接收默认分支的 CI', en: 'Receive the default branches\' CI' },
      hint: { zh: '打开后，默认分支的 CI 失败和恢复会收到，由策略的接收表决定是否成为候选。', en: 'Failures of the default branches\' CI, and their recovery, are received, and the Policy\'s admission table decides whether they become candidates.' } }],
  scope: ({ meta }, config) => {
    const row = scopeOf(meta)
    return { listened: true, observed: row !== undefined && config[OBSERVED[row]], ...row ? { row } : {} }
  },
  health: ['github'],
  channel: {
    send: sendGithub, link: githubLink,
    allowed: (address, config) => !address.repository || config.repositories.some(item => sameName(item.id, address.repository!)),
    notice: {
      fields: [
        { key: 'repository', type: 'text', label: { zh: '仓库 owner/name（留空用第一个）', en: 'Repository owner/name (blank for the first)' }, pattern: '[A-Za-z0-9_.\\-]+/[A-Za-z0-9_.\\-]+' },
        { key: 'number', type: 'text', label: { zh: '目标 Issue 或 PR 编号', en: 'Target Issue or PR number' }, pattern: '[0-9]+' }],
      check: (address, config) => {
        if (!/^[0-9]+$/.test(address.number ?? '') || Number(address.number) <= 0) return 'Enter a positive Issue or PR number'
        const repository = address.repository?.trim()
        if (!repository) return undefined
        if (!REPOSITORY_PATTERN.test(repository)) return 'Enter the repository as owner/name'
        return config.repositories.some(item => sameName(item.id, repository)) ? undefined : `Repository ${repository} is not in the GitHub Source`
      },
      thread: (address, config) => {
        const repository = address.repository?.trim() || config.repositories[0]?.id || ''
        return repository ? githubThreadKey(repository, Number(address.number)) : `${SOURCE}:alert`
      },
    },
  },
  threadContext: githubThreadContext,
  find: (query, config) => {
    const url = /github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)/.exec(query)
    if (url && REPOSITORY_PATTERN.test(url[1]!)) return { threads: [githubThreadKey(url[1]!, Number(url[2]))], terms: [] }
    const number = /^#?(\d+)$/.exec(query.trim())?.[1]
    return { threads: number ? config.repositories.map(item => githubThreadKey(item.id, Number(number))) : [], terms: [] }
  },
  policy: {
    schema: z.object({ allowed: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) }).strict()).default([]),
      bots: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9-]+(\[bot\])?$/) }).strict()).optional() }).strict(),
    fields: [{ key: 'allowed', type: 'rows', label: { zh: '能发起工作的 GitHub 账号', en: 'GitHub accounts that may originate work' },
      columns: [{ key: 'id', type: 'text', label: { zh: '账号', en: 'Account' }, pattern: '[A-Za-z0-9\\-]+' }] },
    { key: 'bots', type: 'rows', label: { zh: '评论可以成为候选的机器人', en: 'Bots whose comments may become candidates' },
      hint: { zh: '名单里的机器人账号（例如 dependabot[bot]）的评论在来源收到时成为推断的候选，交给评估：评论 @ 了智能体，或者打开了“接收仓库里的评论”。它们不能发起明确的请求，也不能停止工单；其他机器人的评论不接收。', en: 'A comment of a bot account on this list, such as dependabot[bot], becomes an inferred candidate for an assessment when the Source receives it: when it mentions the agent, or with Receive comments in the repositories on. Such a comment never makes an explicit request or stops a ticket; other bots\' comments are not admitted.' },
      columns: [{ key: 'id', type: 'text', label: { zh: '账号', en: 'Account' }, pattern: '[A-Za-z0-9\\-]+(\\[bot\\])?' }] }],
    explicit: { zh: '名单里的账号在 Issue 或评论里 @ 智能体的账号。', en: 'An account on the list mentions the agent\'s account in an Issue or a comment.' },
    rows(stored) {
      const config = GithubConfigSchema.partial().parse(stored)
      const note = (observed: boolean | undefined) => observed ? { zh: '全部', en: 'All' } : { zh: '仅 @', en: '@ only' }
      const row = (id: Scope, label: { zh: string; en: string }) => ({ id, label, note: note(config[OBSERVED[id]]),
        cells: { listedUnaddressed: !!config[OBSERVED[id]], unlistedAddressed: true, unlistedUnaddressed: !!config[OBSERVED[id]] } })
      return [row('issues', { zh: '新 Issue', en: 'New Issues' }), row('pulls', { zh: '新 PR', en: 'New pull requests' }),
        row('comments', { zh: '评论', en: 'Comments' }),
        { id: 'ci', label: { zh: '默认分支的 CI', en: 'Default branch CI' }, note: config.observeCi ? { zh: '接收', en: 'Received' } : { zh: '不接收', en: 'Not received' },
          cells: { listedUnaddressed: false, unlistedAddressed: false, unlistedUnaddressed: !!config.observeCi } }]
    },
  },
  environment: {
    variables: [
      { key: 'DSH_SUPERAGENT_GITHUB_REPOSITORY', description: { zh: '这个工单的仓库，owner/name：GitHub 来源的工单取发起它的 Issue 或 PR 所在仓库，其余取第一个监听的仓库。智能体在这里开的 PR，分支最后一段是 DSH_SUPERAGENT_NAME 时（例如 agent/$DSH_SUPERAGENT_NAME）会关联到工单', en: 'This ticket\'s repository, as owner/name: the repository of the Issue or PR that started a GitHub-originated ticket, otherwise the first watched repository. A PR the agent opens from a branch whose last path segment is DSH_SUPERAGENT_NAME (for example agent/$DSH_SUPERAGENT_NAME) binds to the ticket' } },
      { key: 'DSH_SUPERAGENT_GITHUB_REPOSITORIES', description: { zh: '这个来源监听的全部仓库，owner/name，以逗号分隔', en: 'Every repository this Source watches, as owner/name, separated by commas' } },
      { key: 'DSH_SUPERAGENT_GITHUB_ACCOUNT', description: { zh: '智能体的 GitHub 账号；gh 以它登录，除自动合并外的 GitHub 操作都用 gh，不用其他账号或凭据', en: 'The agent\'s GitHub account. gh is signed in to it; use gh for every GitHub operation except auto-merge, and never another account or credential' } },
      { key: 'DSH_SUPERAGENT_GITHUB_COMMIT_EMAIL', description: { zh: '智能体账号的提交邮箱。这里的 git 没有身份：按提示词写明的作者提交，没有写明时用智能体账号和这个邮箱', en: 'Commit email of the agent\'s account. git has no identity here: commit as the author these instructions name, or as the agent\'s account with this email when they name none' } },
      { key: 'DSH_SUPERAGENT_GITHUB_NUMBER', description: { zh: '接下工单的 Issue 或 PR 编号；工单不是从 GitHub 来的时为空', en: 'Number of the Issue or PR that started the ticket; empty when the ticket did not start on GitHub' } },
      { key: 'DSH_SUPERAGENT_GITHUB_PR_HEAD', description: { zh: '接下工单的 PR 的 head 引用 refs/pull/<编号>/head；不是 PR 时为空', en: 'Head ref refs/pull/<number>/head of the PR that started the ticket; empty when it was not a PR' } },
    ],
    values: ({ deployment, trigger }) => {
      const repository = triggerRepository(trigger, deployment.repositories) ?? deployment.repositories[0] ?? ''
      const number = trigger?.source === SOURCE ? Number(trigger.meta.number) || 0 : 0
      return { DSH_SUPERAGENT_GITHUB_REPOSITORY: repository, DSH_SUPERAGENT_GITHUB_REPOSITORIES: deployment.repositories.join(','), DSH_SUPERAGENT_GITHUB_ACCOUNT: deployment.github.login, DSH_SUPERAGENT_GITHUB_COMMIT_EMAIL: deployment.github.noreply, DSH_SUPERAGENT_GITHUB_NUMBER: number ? String(number) : '',
        DSH_SUPERAGENT_GITHUB_PR_HEAD: number && trigger?.meta.isPr === true ? `refs/pull/${number}/head` : '' }
    },
  },
  facts: (deployment): Record<string, Localized | string> => deployment ? {
    cli: { zh: `当前账号 @${deployment.github.login}`, en: `Current account @${deployment.github.login}` },
  } : {},
}

export interface GithubPollState {
  pull?: { etag: string; value: Pull }
  conversation?: { since: string; etag: string }
  inline?: { since: string; etag: string }
  reviews?: string
}
const RATE_LIMIT_FALLBACK_MS = 5 * 60_000
const RATE_LIMIT_MIN_WAIT_MS = 60_000
export class RateLimitError extends Error {
  constructor(readonly retryAt: number) {
    super(`GitHub API rate limit reached; next poll at ${new Date(retryAt).toISOString()}`)
  }
}
function stopIfLimited(error: unknown): void {
  if (error instanceof RateLimitError) throw error
  const limited = rateLimit(error)
  if (!limited) return
  throw new RateLimitError(Math.max(Date.now() + RATE_LIMIT_MIN_WAIT_MS, (limited.retryAt ?? Date.now() + RATE_LIMIT_FALLBACK_MS) + 1000))
}
function pollState(ctx: SourceContext, repository: string, number: number): GithubPollState {
  return ctx.state.get(KV.github.poll(repository, number)) ?? {}
}
function patchPoll(ctx: SourceContext, repository: string, number: number, patch: Partial<GithubPollState>): void {
  ctx.state.set(KV.github.poll(repository, number), { ...pollState(ctx, repository, number), ...patch })
}
export const name = 'dsh-superagent-github'
export const inject = ['orchestrator']
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.orchestrator.sources.register(githubKind), 'github: source kind')
  ctx.effect(() => {
    const source = sourceContext(ctx.orchestrator, githubKind)
    const controller = new AbortController()
    const running = watch(source, controller.signal)
      .catch((error: unknown) => { source.report('github', { state: 'error', detail: errorSummary(error) }) })
    return async () => { controller.abort(); await running }
  })
}
export function pollFailure(failures: number, threshold: number, error: unknown): Health | undefined {
  return failures >= threshold ? health('error', 'pollFailures', { count: String(failures), error: errorSummary(error) }) : undefined
}
async function watch(ctx: SourceContext, signal: AbortSignal): Promise<void> {
  let interval = 60
  let failures = 0
  await ctx.ready
  if (!ctx.configured()) { ctx.report('github', health('paused', 'setupPending')); return }
  while (!signal.aborted) {
    const config = ctx.config<GithubConfig>(SOURCE)
    try {
      if (config) interval = await pollRound(ctx, signal)
      else ctx.report('github', health('paused', 'sourceOff'))
      failures = 0
    } catch (error) {
      if (error instanceof RateLimitError) {
        failures = 0
        interval = Math.max(60, Math.ceil((error.retryAt - Date.now()) / 1000))
        if (!signal.aborted) ctx.report('github', health('paused', 'rateLimited', { until: new Date(error.retryAt).toISOString() }))
      } else {
        failures += 1
        const failed = pollFailure(failures, config?.failuresBeforeError ?? 1, error)
        if (!signal.aborted && failed) ctx.report('github', failed)
      }
    }
    await pause(Math.max(interval, ctx.config<GithubConfig>(SOURCE)?.pollSeconds ?? 60) * 1000, signal)
  }
}
interface Round {
  started: string; signal?: AbortSignal | undefined
  pulls: Map<string, Promise<Pull>>; read: Set<string>; failures: string[]; dropped: string[]; abandoned: string[]
  tally: Tally
}
const newRound = (signal?: AbortSignal): Round => ({ started: new Date().toISOString(), signal, pulls: new Map(), read: new Set(),
  failures: [], dropped: [], abandoned: [], tally: { skipped: 0 } })
const stopped = (ctx: SourceContext, round: Round): boolean => !!round.signal?.aborted || !ctx.config(SOURCE)
const pullId = (repository: string, number: number): string => `${repository}:${number}`
export interface Retry { since: string; pr: boolean; failedAt?: string; attempts?: number }
const RETRY_WINDOW_MS = 24 * 3600_000
const deleted = (error: unknown): boolean => error instanceof CliError && error.code === 410
function failed(ctx: SourceContext, round: Round, repository: string, number: number, error: unknown, abandoned = false): void {
  const where = `${repository}#${number}`
  if (deleted(error)) round.dropped.push(where)
  else if (abandoned) round.abandoned.push(where)
  else round.failures.push(`${where}: ${errorSummary(error)}`)
  ctx.threads.patch(githubThreadKey(repository, number), { pollError: errorSummary(error) })
}
function included(raw: string): { headers: string; body: string } {
  const split = raw.search(/\r?\n\r?\n/)
  if (split < 0) throw new Error('GitHub returned no HTTP headers')
  return { headers: raw.slice(0, split), body: raw.slice(split).trim() }
}
const ListedSchema = CommentSchema.extend({ issue_url: z.string().nullish(), pull_request_url: z.string().nullish() })
const STREAMS = [
  { id: 'issues', observed: (config: GithubConfig) => config.observeIssues || config.observePulls, path: 'issues?state=all' },
  { id: 'comments', observed: (config: GithubConfig) => config.observeComments, path: 'issues/comments?' },
  { id: 'review-comments', observed: (config: GithubConfig) => config.observeComments, path: 'pulls/comments?' },
] as const
async function pollRepository(ctx: SourceContext, repository: string, round: Round): Promise<void> {
  const config = ctx.config<GithubConfig>(SOURCE)
  if (!config) return
  for (const stream of STREAMS) {
    if (stopped(ctx, round)) return
    const name = KV.github.stream(repository, stream.id)
    if (!stream.observed(config)) { ctx.state.set(name, undefined); continue }
    try { await readStream(ctx, repository, round, stream.id, stream.path, config) }
    catch (error) {
      stopIfLimited(error)
      if (!stopped(ctx, round)) round.failures.push(`${repository} ${stream.id}: ${errorSummary(error)}`)
    }
  }
  if (!config.observeCi) {
    const seen = ctx.state.get(KV.github.branchCi(repository))
    ctx.state.set(KV.github.branchCi(repository), seen && { revision: seen.revision })
    return
  }
  try { await pollBranchCi(ctx, repository, round) }
  catch (error) {
    stopIfLimited(error)
    if (!stopped(ctx, round)) round.failures.push(`${repository} default branch CI: ${errorSummary(error)}`)
  }
}
async function readStream(ctx: SourceContext, repository: string, round: Round, id: string, path: string, config: GithubConfig): Promise<void> {
  const name = KV.github.stream(repository, id)
  const stored = ctx.state.get(name)
  const kinds = id === 'issues' ? [...config.observeIssues ? ['issues'] : [], ...config.observePulls ? ['pulls'] : []] : ['comments']
  const before = typeof stored?.started === 'object' ? stored.started : {}
  const started: Record<string, string> = Object.fromEntries(kinds.map(kind => [kind, before[kind] ?? round.started]))
  const horizon = Math.floor((Date.parse(round.started) - POLL_HORIZON_MS) / 3_600_000) * 3_600_000
  const since = new Date(Math.max(Date.parse(stored?.since ?? round.started), horizon)).toISOString()
  const conditional = stored?.etag && stored.since === since ? ['-H', `If-None-Match: ${stored.etag}`] : []
  let raw: string
  const listed = `${path}&sort=updated&direction=asc&per_page=100&since=${encodeURIComponent(since)}`
  try { raw = await ctx.commands.forRepository(repository).withSignal(round.signal).api(listed, '--include', ...conditional) }
  catch (error) {
    if (error instanceof CliError && error.code === 304) return
    throw error
  }
  const { headers, body } = included(raw)
  const items = validItems(ListedSchema, z.array(z.unknown()).parse(JSON.parse(body)), round.tally)
  const { login } = ctx.deployment.github
  const fresh = (at: string | null | undefined, kind: string) =>
    kind in started && Date.parse(at ?? '') >= Math.max(Date.parse(started[kind]!), horizon)
  for (const item of items) {
    if (stopped(ctx, round)) throw new Error('The GitHub Source stopped during the poll')
    if (sameName(item.user.login, login)) continue
    if (id === 'issues') {
      const issue = IssueSchema.safeParse(item)
      const pr = issue.success && !!issue.data.pull_request
      if (!issue.success || !fresh(issue.data.created_at, pr ? 'pulls' : 'issues')) continue
      await ctx.receive(pr ? pullTrigger(issue.data, login, repository) : issueTrigger(issue.data, login, repository))
      nameThread(ctx, repository, issue.data.number, issue.data.title)
      continue
    }
    const number = Number(/\/(?:issues|pulls)\/(\d+)$/.exec((id === 'comments' ? item.issue_url : item.pull_request_url) ?? '')?.[1])
    if (!number || !fresh(item.updated_at ?? item.created_at, 'comments')) continue
    const isPr = id === 'review-comments' || /\/pull\//.test(item.html_url ?? '')
    const ref = { repository, number, isPr, ...item.html_url ? { url: item.html_url } : {} }
    const trigger = commentTrigger(item, ref, id === 'comments' ? 'conversation' : 'inline', login)
    if (trigger.text) await ctx.receive(trigger)
  }
  const newest = Math.max(...items.map(item => Date.parse(item.updated_at ?? '')).filter(Number.isFinite))
  const moved = Number.isFinite(newest) ? cursorAt(new Date(newest).toISOString()) : since
  const next = Date.parse(moved) > Date.parse(since) ? moved : since
  const etag = /^etag:\s*(.+)$/im.exec(headers)?.[1]?.trim()
  ctx.state.set(name, { since: next, started, ...etag && next === since ? { etag } : {} })
}
async function pollBranchCi(ctx: SourceContext, repository: string, round: Round): Promise<void> {
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  const { default_branch: branch } = await commands.api(z.looseObject({ default_branch: z.string() }), '')
  const head = await commands.api(z.looseObject({ sha: z.string() }), `commits/${encodeURIComponent(branch)}`)
  const snapshot = await pullChecks(commands, head.sha, round.tally)
  const previous = ctx.state.get(KV.github.branchCi(repository))
  const known = previous?.branch === branch ? previous.failures : undefined
  const failures = ciFailures(snapshot)
  const counts = ciCounts(snapshot)
  const now = failures.length || !counts.running ? failures : known ?? []
  let revision = previous?.revision ?? 0
  if (known && JSON.stringify(now) !== JSON.stringify(known)) {
    revision += 1
    const summary = ciSummary(snapshot, branch, `github/${repository}/commits/${head.sha}/checks`)
    const url = `https://github.com/${repository}/commit/${head.sha}`
    await ctx.receive(branchCiTrigger(repository, branch, head.sha, revision, summary, url))
    ctx.threads.describe(githubCiThreadKey(repository, branch), { label: `CI on ${branch}`, facts: { ci: ciFact(counts) } })
  }
  ctx.state.set(KV.github.branchCi(repository), { branch, failures: now, revision })
}
export async function pollRound(ctx: SourceContext, signal?: AbortSignal): Promise<number> {
  const round = newRound(signal)
  const failures: unknown[] = []
  let count = 0
  let interval = 60
  const repositories = ctx.deployment.repositories
  for (const repository of repositories) {
    if (stopped(ctx, round)) break
    const notified = await pollNotifications(ctx, repository, round).then(value => ({ value }), (error: unknown) => ({ error }))
    if ('error' in notified) {
      stopIfLimited(notified.error)
      failures.push(notified.error)
    } else {
      count += notified.value.count
      interval = Math.max(interval, notified.value.interval)
    }
    await pollRepository(ctx, repository, round)
  }
  await pollTicketPulls(ctx, signal, round)
  await pollThreads(ctx, signal, round)
  if (failures.length) throw failures[0]
  if (signal?.aborted) return interval
  if (round.failures.length) throw new Error(`${round.failures.length} GitHub reads failed: ${round.failures.slice(0, 3).join('; ')}`)
  const named = (items: string[]) => [...new Set(items)].sort().join(', ')
  const dropped = (round.dropped.length ? `; deleted on GitHub: ${named(round.dropped)}` : '')
    + (round.abandoned.length ? `; dropped after their reads kept failing: ${named(round.abandoned)}` : '')
    + (round.tally.skipped ? `; ${round.tally.skipped} unreadable items skipped` : '')
  ctx.report('github', { state: 'ready', detail: `${count} notifications; next poll ≥ ${interval}s${dropped}`, at: round.started })
  return interval
}
async function pollNotifications(ctx: SourceContext, repository: string, round: Round): Promise<{ count: number; interval: number }> {
  const { state } = ctx
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  const sinceKey = KV.github.since(repository)
  const since = state.get(sinceKey) ?? round.started
  if (state.get(sinceKey) === undefined) state.set(sinceKey, since)
  const path = `notifications?all=true&per_page=50&since=${encodeURIComponent(since)}`
  const raw = await commands.api(path, '--include')
  const split = raw.search(/\r?\n\r?\n/)
  if (split < 0) throw new Error('GitHub returned no HTTP headers')
  const headers = raw.slice(0, split)
  const body = raw.slice(split).trim()
  const asked = Number(/x-poll-interval:\s*(\d+)/i.exec(headers)?.[1] ?? 60)
  const interval = Math.max(60, Number.isFinite(asked) ? asked : 60)
  const notifications = /rel="next"/.test(headers)
    ? await commands.pages(NotificationSchema, path, round.tally)
    : validItems(NotificationSchema, z.array(z.unknown()).parse(JSON.parse(body)), round.tally)
  const retries = { ...state.get(KV.github.retries(repository)) }
  const items = new Map(Object.entries(retries).map(([number, retry]) => [Number(number), retry]))
  for (const notification of notifications.reverse()) {
    if (!sameName(notification.repository.full_name, repository)) continue
    const address = githubAddress(notification.subject.url ?? '', repository)
    if (!address || address.discussion || items.has(address.number)) continue
    const { number, pr } = address
    items.set(number, { since: [state.get(KV.github.cursor(repository, number)) ?? since, since].sort().at(-1)!, pr })
  }
  for (const [number, item] of items) {
    if (stopped(ctx, round)) return { count: notifications.length, interval }
    round.read.add(pullId(repository, number))
    try {
      await readNotified(ctx, repository, round, number, item)
      delete retries[number]
    } catch (error) {
      stopIfLimited(error)
      if (stopped(ctx, round)) return { count: notifications.length, interval }
      const retry = { ...item, failedAt: item.failedAt ?? round.started, attempts: (item.attempts ?? 0) + 1 }
      const abandoned = Date.parse(round.started) - Date.parse(retry.failedAt) >= RETRY_WINDOW_MS
      failed(ctx, round, repository, number, error, abandoned)
      if (!deleted(error) && !abandoned) { retries[number] = retry; continue }
      delete retries[number]
    }
  }
  ctx.atomic(() => { state.set(sinceKey, cursorAt(round.started)); state.set(KV.github.retries(repository), retries) })
  return { count: notifications.length, interval }
}
async function readNotified(ctx: SourceContext, repository: string, round: Round, number: number, item: Retry): Promise<void> {
  const { since } = item
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  let isPr = item.pr
  if (!isPr) {
    const issue = await commands.api(IssueSchema, `issues/${number}`)
    isPr = !!issue.pull_request
    if (!isPr) {
      const { login } = ctx.deployment.github
      const opened = Date.parse(issue.created_at) >= Date.parse(since) && !sameName(issue.user.login, login)
      if (opened) await ctx.receive(issueTrigger(issue, login, repository))
      await intakeComments(ctx, repository, { repository, number, isPr: false, url: issue.html_url }, since, round)
      nameThread(ctx, repository, number, issue.title)
    }
  }
  if (isPr) {
    const pr = await pull(ctx, round, repository, number)
    const { login } = ctx.deployment.github
    if (pr.created_at && Date.parse(pr.created_at) >= Date.parse(since) && !sameName(pr.user.login, login)) {
      const opened = { number, title: pr.title ?? '', body: pr.body, user: pr.user, created_at: pr.created_at, html_url: pr.html_url }
      await ctx.receive(pullTrigger(opened, login, repository))
    }
    await intakeComments(ctx, repository, { repository, number, isPr: true, url: pr.html_url, prAuthor: pr.user.login }, since, round)
    if (pr.title) nameThread(ctx, repository, number, pr.title)
  }
  ctx.state.set(KV.github.cursor(repository, number), cursorAt(round.started))
  ctx.threads.patch(githubThreadKey(repository, number), { pollError: undefined })
}
function pull(ctx: SourceContext, round: Round, repository: string, number: number): Promise<Pull> {
  const id = pullId(repository, number)
  let read = round.pulls.get(id)
  if (!read) {
    read = cachedPull(ctx, round, repository, number).then(async pr => { await observePull(ctx, repository, pr); return pr })
    round.pulls.set(id, read)
  }
  return read
}
async function cachedPull(ctx: SourceContext, round: Round, repository: string, number: number): Promise<Pull> {
  const cached = pollState(ctx, repository, number).pull
  const response = await ctx.commands.forRepository(repository).withSignal(round.signal).apiWithHeaders(`pulls/${number}`, ...(cached ? ['-H', `If-None-Match: ${cached.etag}`] : []))
  if (!response) {
    if (!cached) throw new Error(`GitHub answered 304 for pull request #${number} without a cached read`)
    return cached.value
  }
  const pr: Pull = { ...PullSchema.parse(JSON.parse(response.body)), number }
  const etag = header(response.headers, 'etag')
  if (etag) patchPoll(ctx, repository, number, { pull: { etag, value: pr } })
  return pr
}
async function intakeComments(ctx: SourceContext, repository: string, ref: PullRef, since: string, round: Round): Promise<void> {
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  const { login } = ctx.deployment.github
  const kinds = ref.isPr ? ['conversation', 'inline', 'review'] as const : ['conversation'] as const
  for (const kind of kinds) {
    const suffix = `&since=${encodeURIComponent(since)}`
    const path = kind === 'conversation' ? `issues/${ref.number}/comments?per_page=100${suffix}` : kind === 'inline' ? `pulls/${ref.number}/comments?per_page=100${suffix}` : `pulls/${ref.number}/reviews?per_page=100`
    const comments = await commands.pages(CommentSchema, path, round.tally)
    for (const comment of comments) {
      if (stopped(ctx, round)) throw new Error('The GitHub Source stopped during the poll')
      const timestamp = Date.parse(comment.updated_at ?? comment.submitted_at ?? comment.created_at ?? '')
      if (!Number.isFinite(timestamp) || timestamp < Date.parse(since)) continue
      if (sameName(comment.user.login, login)) continue
      const trigger = commentTrigger(comment, ref, kind, login)
      if (trigger.text) await ctx.receive(trigger)
    }
  }
}
export async function pollTicketPulls(ctx: SourceContext, signal?: AbortSignal, round = newRound(signal)): Promise<void> {
  const refs = [...new Map(ctx.tickets.open().flatMap(ticket => pullsOf(ticket, true)).map(ref => [pullId(ref.repository, ref.number), ref])).values()]
  for (const ref of refs) {
    if (stopped(ctx, round)) return
    try {
      const pr = await pull(ctx, round, ref.repository, ref.number)
      if (pr.state !== 'closed' && !pr.merged) await pollChecks(ctx, round, ref.repository, ref.number, pr)
    } catch (error) {
      stopIfLimited(error)
      if (!stopped(ctx, round)) failed(ctx, round, ref.repository, ref.number, error)
    }
  }
}
const CI_NOTIFY_INTERVAL_MS = 5 * 60_000
async function pollChecks(ctx: SourceContext, round: Round, repository: string, number: number, pr: Pull): Promise<void> {
  const snapshot = await pullChecks(ctx.commands.forRepository(repository).withSignal(round.signal), pr.head.sha, round.tally)
  const fingerprint = key(JSON.stringify(snapshot))
  const previous = ctx.state.get(KV.github.ci(repository, number))
  const counts = ciCounts(snapshot)
  const describe = () => ctx.threads.describe(githubThreadKey(repository, number), { facts: { ci: ciFact(counts) } })
  if (!previous) {
    ctx.state.set(KV.github.ci(repository, number), { fingerprint, revision: 0, notifiedFingerprint: fingerprint, notifiedAt: round.started })
    describe()
    return
  }
  const notified = previous.notifiedFingerprint ?? previous.fingerprint
  if (fingerprint === notified) {
    if (previous.fingerprint !== fingerprint || previous.notifiedFingerprint === undefined) {
      ctx.state.set(KV.github.ci(repository, number), { ...previous, fingerprint, notifiedFingerprint: notified, notifiedAt: previous.notifiedFingerprint === undefined ? round.started : previous.notifiedAt ?? round.started })
      describe()
    }
    return
  }
  const total = snapshot.checks.length + (snapshot.statuses?.length ?? 0)
  const settled = counts.running === 0 && total > 0
  const last = previous.notifiedAt ? Date.parse(previous.notifiedAt) : NaN
  const due = total > 0 && (settled || !Number.isFinite(last) || Date.parse(round.started) - last >= CI_NOTIFY_INTERVAL_MS)
  const revision = due ? previous.revision + 1 : previous.revision
  if (due) await ctx.receive(ciTrigger(repository, pr, revision, ciSummary(snapshot, `PR #${number}`, `github/${repository}/pulls/${number}/checks`)))
  ctx.state.set(KV.github.ci(repository, number), due
    ? { fingerprint, revision, notifiedFingerprint: fingerprint, notifiedAt: round.started }
    : { fingerprint, revision, notifiedFingerprint: notified, notifiedAt: previous.notifiedAt ?? round.started })
  describe()
}
function nameThread(ctx: SourceContext, repository: string, number: number, title: string): void {
  const thread = githubThreadKey(repository, number)
  ctx.threads.patch(thread, { repository, title })
  ctx.threads.describe(thread, { label: `${repository}#${number} ${title}`, facts: { number: { value: `#${number}` } } })
}
export async function pollThreads(ctx: SourceContext, signal?: AbortSignal, round = newRound(signal)): Promise<void> {
  await pollEach(ctx, SOURCE, () => stopped(ctx, round), async thread => {
    try { await pollThread(ctx, round, thread) }
    catch (error) {
      stopIfLimited(error)
      if (stopped(ctx, round)) throw error
      const parsed = parseGithubThreadId(thread.ref.id)
      if (deleted(error)) round.dropped.push(parsed?.number !== undefined ? `${parsed.repository}#${parsed.number}` : thread.ref.id)
      else round.failures.push(`${thread.key}: ${errorSummary(error)}`)
      throw error
    }
  }, thread => round.read.has(thread.ref.id), error => error instanceof RateLimitError)
}
async function pollThread(ctx: SourceContext, round: Round, thread: Thread): Promise<void> {
  const parsed = parseGithubThreadId(thread.ref.id)
  if (!parsed || parsed.number === undefined) {
    if (parsed?.branch !== undefined) return
    throw new Error('Subscribed thread has no GitHub issue or PR number')
  }
  const { repository, number } = parsed
  round.read.add(pullId(repository, number))
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  if (typeof thread.meta.isPr !== 'boolean' || typeof thread.meta.title !== 'string') {
    const issue = await commands.api(IssueSchema, `issues/${number}`)
    ctx.threads.patch(thread.key, { repository, number, isPr: !!issue.pull_request, url: issue.html_url })
    if (issue.title) nameThread(ctx, repository, number, issue.title)
    thread = ctx.threads.get(thread.key) ?? thread
  }
  const since = ctx.state.get(KV.github.cursor(repository, number)) ?? thread.createdAt
  if (thread.meta.isPr === true) {
    const pr = await pull(ctx, round, repository, number)
    await pollThreadComments(ctx, round, repository, { repository, number, isPr: true, url: pr.html_url, prAuthor: pr.user.login }, since)
  } else await pollThreadComments(ctx, round, repository, { repository, number, isPr: false }, since)
}
async function pollThreadComments(ctx: SourceContext, round: Round, repository: string, ref: PullRef, since: string): Promise<void> {
  const commands = ctx.commands.forRepository(repository).withSignal(round.signal)
  const { login } = ctx.deployment.github
  const number = ref.number
  const kinds = ref.isPr ? ['conversation', 'inline', 'reviews'] as const : ['conversation'] as const
  let newest = NaN
  const etags: Partial<Pick<GithubPollState, 'conversation' | 'inline' | 'reviews'>> = {}
  for (const kind of kinds) {
    const suffix = `&since=${encodeURIComponent(since)}`
    const path = kind === 'conversation' ? `issues/${number}/comments?per_page=100${suffix}`
      : kind === 'inline' ? `pulls/${number}/comments?per_page=100${suffix}` : `pulls/${number}/reviews?per_page=100`
    const cached = pollState(ctx, repository, number)
    const prior = kind === 'reviews' ? cached.reviews : cached[kind]?.since === since ? cached[kind]?.etag : undefined
    const response = await commands.apiWithHeaders(path, ...(prior ? ['-H', `If-None-Match: ${prior}`] : []))
    if (!response) continue
    const paginated = (header(response.headers, 'link') ?? '').includes('rel="next"')
    const comments = paginated ? await commands.pages(CommentSchema, path, round.tally)
      : validItems(CommentSchema, z.array(z.unknown()).parse(JSON.parse(response.body)), round.tally)
    for (const comment of comments) {
      if (stopped(ctx, round)) throw new Error('The GitHub Source stopped during the poll')
      const timestamp = Date.parse(comment.updated_at ?? comment.submitted_at ?? comment.created_at ?? '')
      if (Number.isFinite(timestamp)) newest = Number.isFinite(newest) ? Math.max(newest, timestamp) : timestamp
      if (!Number.isFinite(timestamp) || timestamp < Date.parse(since)) continue
      if (sameName(comment.user.login, login)) continue
      const trigger = commentTrigger(comment, ref, kind === 'reviews' ? 'review' : kind, login)
      if (trigger.text) await ctx.receive(trigger)
    }
    const etag = paginated ? undefined : header(response.headers, 'etag')
    if (etag) {
      if (kind === 'reviews') etags.reviews = etag
      else etags[kind] = { since, etag }
    }
  }
  const moved = Number.isFinite(newest) ? cursorAt(new Date(newest).toISOString()) : since
  const next = Date.parse(moved) > Date.parse(since) ? moved : since
  const previousState = pollState(ctx, repository, number)
  const keep = next === since
  const cached = (kind: 'conversation' | 'inline', etag: { since: string; etag: string } | undefined) =>
    keep ? etag ?? (previousState[kind]?.since === since ? previousState[kind] : undefined) : undefined
  patchPoll(ctx, repository, number, { conversation: cached('conversation', etags.conversation), inline: cached('inline', etags.inline),
    reviews: etags.reviews ?? previousState.reviews })
  if (next !== since) ctx.state.set(KV.github.cursor(repository, number), next)
}
