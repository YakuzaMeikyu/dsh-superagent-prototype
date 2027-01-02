import type { PromptVersion } from './app/prompts.ts'
import type { SettingsVersion } from './app/store.ts'
import type { MainUsageRecord, SessionUsageRecord } from './app/usage.ts'
import type { CnHolidayCalendar } from './cn-holidays.ts'
import type { SettingsSave } from './policy.ts'
import type { GithubPollState, Retry } from './sources/github.ts'

export type Key<V> = string & { readonly __value?: V }
export type Family<V, A extends unknown[]> = ((...name: A) => Key<V>) & { readonly prefix: string }
export const record = <V>(key: string) => key as Key<V>
export function family<V, A extends unknown[] = [string]>(prefix: string, format = (...name: A) => name.join(':')): Family<V, A> {
  return Object.assign((...name: A) => `${prefix}${format(...name)}` as Key<V>, { prefix })
}

export const KV = {
  store: { schema: record<number>('schema') },
  settings: { revision: record<number>('settings-revision'),
    block: family<number, [block: SettingsSave]>('settings-block-revision:'),
    version: family<SettingsVersion, [revision: number]>('settings-version:') },
  prompts: { revision: record<number>('prompt-revision'), version: family<PromptVersion, [revision: number]>('prompt-version:'),
    builtIn: family<string, [base: string]>('prompt-built-in:') },
  runtime: { masterId: record<string>('master-id') },
  workers: {
    control: record<{ role: 'all' | 'control' | 'worker'; at: string; pid: number }>('workers-control'),
    worker: family<{ id: string; startedAt: string; heartbeatAt: string; pid: number }, [id: string]>('workers-worker:'),
    owner: family<{ workerId: string; assignmentId: string; at: string }, [ticketId: string]>('workers-owner:'),
  },
  executor: { workspaceCleanup: family<number, [worker: string]>('executor-workspace-cleanup:') },
  sessions: { prompts: family<number[], [session: string]>('session-prompts:') },
  usage: { session: family<SessionUsageRecord, [worker: string, session: string]>('usage-session:'),
    main: family<MainUsageRecord, [worker: string, session: string]>('usage-main:') },
  intake: { holidays: record<CnHolidayCalendar>('intake-holidays') },
  queues: { relays: record<{ id: string; text: string }[]>('relay-queue'), unsubscribed: record<string[]>('subscription-results'),
    prompts: record<number | null>('prompt-notification'), settings: record<number | null>('settings-notification') },
  sources: { labels: family<Record<string, string>, [source: string]>('source-labels:') },
  github: { since: family<string, [repository: string]>('github-since:'),
    retries: family<Record<string, Retry>, [repository: string]>('github-retry:'),
    cursor: family<string, [repository: string, number: number]>('github-cursor:'),
    poll: family<GithubPollState, [repository: string, number: number]>('github-poll:'),
    stream: family<{ since: string; started: Record<string, string>; etag?: string }, [repository: string, stream: string]>('github-stream:'),
    branchCi: family<{ branch?: string; failures?: string[]; revision: number }, [repository: string]>('github-branch-ci:'),
    ci: family<{ fingerprint: string; revision: number; notifiedFingerprint?: string; notifiedAt?: string }, [repository: string, number: number]>('github-ci:') },
  feishu: { chats: record<Record<string, boolean>>('feishu-chats'), history: family<string, [chat: string]>('feishu-history:'),
    topics: family<Record<string, string>, [chat: string]>('feishu-history-threads:'),
    seen: family<string[], [thread: string]>('thread-seen:'), initialized: family<boolean, [thread: string]>('thread-initialized:') },
}
