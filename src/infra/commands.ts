import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { Deployment } from '../deployment.ts'
import { sameName } from './text.ts'

const exec = promisify(execFile)
const TIMEOUT_MS = 90_000
const RETRY_DELAYS_MS = [1_000, 2_000]
const TRANSIENT_NETWORK = /(?:unexpected )?EOF|TLS handshake|connection reset|connection refused|i\/o timeout|context deadline exceeded|Client\.Timeout|http2: client connection lost|server closed|broken pipe|no such host|temporary failure in name resolution|network is unreachable|connection timed out|read tcp|write tcp/i
const WRITE_FLAGS = new Set(['--method', '-X', '-f', '-F', '--field', '--raw-field', '--input'])
export class CliError extends Error {
  constructor(message: string, readonly code?: number, readonly exitCode?: number, readonly response?: string, readonly attempts?: number) { super(message) }
}
export function transientNetworkError(error: unknown): boolean {
  return error instanceof CliError && error.code === undefined && TRANSIENT_NETWORK.test(error.message)
}
export function errorDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/(https?:\/\/[^\s"?]+)\?[^\s"]*/g, '$1').replace(/\s+/g, ' ').trim()
}
export function errorSummary(error: unknown, limit = 300): string {
  const attempts = error instanceof CliError && (error.attempts ?? 0) > 1 ? ` (after ${error.attempts} attempts)` : ''
  const text = `${errorDetail(error)}${attempts}`
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}
function aborted(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}
function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(aborted()); return }
    const stop = () => { clearTimeout(timer); reject(aborted()) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}
export function commandError(error: unknown, program = 'command'): Error {
  if (error instanceof Error && error.name === 'AbortError') return error
  const exitCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'number' ? error.code : undefined
  const stdout = error && typeof error === 'object' && 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
  if (error && typeof error === 'object' && 'stderr' in error && typeof error.stderr === 'string') {
    const stderr = error.stderr.trim()
    let parsed: { error?: { code?: number; message?: string } } | undefined
    try { parsed = JSON.parse(stderr.slice(stderr.indexOf('{'))) as typeof parsed }
    catch {  }
    const code = parsed?.error?.code
    if (parsed?.error?.message) return new CliError(`${parsed.error.message}${code ? ` (${code})` : ''}`, code, exitCode, stdout)
    if (stderr) return new CliError(stderr.slice(0, 2000), Number(/\bHTTP (\d{3})\b/.exec(stderr)?.[1]) || undefined, exitCode, stdout)
  }
  return new CliError(`${basename(program)} ${ended(error)}`, undefined, exitCode, stdout)
}
export interface RateLimit { retryAt?: number }
const RATE_LIMIT = /(?:API rate limit exceeded|secondary rate limit|abuse detection mechanism)/i
export function rateLimit(error: unknown): RateLimit | undefined {
  if (!(error instanceof CliError) || (error.code !== 403 && error.code !== 429) || !RATE_LIMIT.test(error.message)) return undefined
  const headers = error.response ?? ''
  const retry = Number(/^retry-after:\s*(\d+)/im.exec(headers)?.[1])
  const reset = Number(/^x-ratelimit-reset:\s*(\d+)/im.exec(headers)?.[1])
  const retryAt = Number.isFinite(retry) && retry > 0 ? Date.now() + retry * 1000 : Number.isFinite(reset) && reset > 0 ? reset * 1000 : undefined
  return retryAt === undefined ? {} : { retryAt }
}
export function header(headers: string, name: string): string | undefined {
  return new RegExp(`^${name}:\\s*(.+)$`, 'im').exec(headers)?.[1]?.trim()
}
function ended(error: unknown): string {
  const { killed, signal, code } = (error ?? {}) as { killed?: boolean; signal?: string | null; code?: unknown }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'printed more output than it may'
  if (killed && signal === 'SIGTERM') return `timed out after ${TIMEOUT_MS / 1000} s`
  if (signal) return `was stopped by ${signal}`
  if (typeof code === 'number') return `exited with code ${code}`
  return typeof code === 'string' ? `could not run: ${code}` : 'failed'
}
export interface Tally { skipped: number }
export function validItems<T>(item: z.ZodType<T>, list: readonly unknown[], tally?: Tally): T[] {
  const items = list.flatMap(value => { const parsed = item.safeParse(value); return parsed.success ? [parsed.data] : [] })
  if (tally) tally.skipped += list.length - items.length
  return items
}
function membership(error: unknown): unknown {
  if (!(error instanceof CliError) || error.code !== 232011) return error
  const hint = 'The Feishu bot is not a member of the chat. Add the bot in the chat settings, then retry.'
  return new CliError(hint, error.code, error.exitCode)
}
export class Commands {
  constructor(private readonly resolved: () => Deployment, private readonly environment: Record<string, string | undefined>, private readonly signal: AbortSignal,
    private readonly selected?: string) {}
  get deployment(): Deployment { return this.resolved() }
  get repository(): string {
    if (this.selected) return this.selected
    const first = this.deployment.repositories[0]
    if (!first) throw new Error('The GitHub Source lists no repository')
    return first
  }
  forRepository(repository: string): Commands {
    const match = this.deployment.repositories.find(item => sameName(item, repository))
    if (!match) throw new Error(`GitHub repository is not configured: ${repository}`)
    return this.derive({ selected: match })
  }
  withSignal(signal?: AbortSignal): Commands {
    return signal ? this.derive({ signal: AbortSignal.any([this.signal, signal]) }) : this
  }
  private derive(overrides: { selected?: string; signal?: AbortSignal }): Commands {
    const view = Object.create(this) as Commands
    for (const [name, value] of Object.entries(overrides)) Object.defineProperty(view, name, { value, enumerable: false, writable: true, configurable: true })
    return view
  }
  async run(program: string, args: string[], cwd?: string): Promise<string> {
    try {
      const { stdout } = await exec(program, args, { cwd, signal: this.signal, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, ...this.environment, GH_PROMPT_DISABLED: '1', LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' } })
      return stdout
    } catch (error) { throw commandError(error, program) }
  }
  async gh<T>(args: string[]): Promise<T> { return JSON.parse(await this.githubRun(args)) as T }
  async api<T>(schema: z.ZodType<T>, path: string, ...flags: string[]): Promise<T>
  async api(path: string, ...flags: string[]): Promise<string>
  async api<T>(schema: z.ZodType<T> | string, ...rest: string[]): Promise<T | string> {
    if (typeof schema === 'string') return this.githubRun(['api', this.path(schema), ...rest])
    const [path = '', ...flags] = rest
    return schema.parse(await this.gh(['api', this.path(path), ...flags]))
  }
  async pages<T>(item: z.ZodType<T>, path: string, tally?: Tally): Promise<T[]> {
    const pages = z.array(z.array(z.unknown())).parse(await this.gh(['api', this.path(path), '--paginate', '--slurp']))
    return validItems(item, pages.flat(), tally)
  }
  async apiWithHeaders(path: string, ...flags: string[]): Promise<{ headers: string; body: string } | undefined> {
    let raw: string
    try { raw = await this.githubRun(['api', this.path(path), '--include', ...flags]) }
    catch (error) { if (error instanceof CliError && error.code === 304) return undefined; throw error }
    const split = raw.search(/\r?\n\r?\n/)
    if (split < 0) throw new Error('GitHub returned no HTTP headers')
    return { headers: raw.slice(0, split), body: raw.slice(split).trim() }
  }
  private async githubRun(args: string[]): Promise<string> {
    const retries = args.some(arg => WRITE_FLAGS.has(arg)) ? [] : RETRY_DELAYS_MS
    for (let attempt = 0; ; attempt++) {
      try { return await this.run(this.deployment.github.cli, args) }
      catch (error) {
        if (attempt >= retries.length || !transientNetworkError(error) || this.signal.aborted) {
          if (error instanceof CliError && attempt > 0) throw new CliError(error.message, error.code, error.exitCode, error.response, attempt + 1)
          throw error
        }
        await waitForRetry(retries[attempt]!, this.signal)
      }
    }
  }
  private path(path: string): string {
    const outside = /^\/|^[a-z]+:|(^|\/)\.\.?(\/|\?|$)/i.test(path)
    if (outside) throw new Error('GitHub calls are restricted to the configured repositories')
    return path ? `repos/${this.repository}/${path}` : `repos/${this.repository}`
  }
  async lark<T>(args: string[], cwd?: string): Promise<T> {
    const bot = this.deployment.feishu
    if (!bot) throw new Error('The Feishu Source has no working bot CLI')
    const output = await this.run(bot.cli, [...args, '--as', 'bot', '--format', 'json'], cwd)
      .catch((error: unknown) => { throw membership(error) })
    const result = JSON.parse(output) as { ok: boolean; data: T; error?: { code?: number; message?: string } }
    const code = result.error?.code
    if (!result.ok) throw membership(new CliError(`${result.error?.message ?? 'Feishu command failed'}${code ? ` (${code})` : ''}`, code))
    return result.data
  }
  async git(args: string[], cwd: string): Promise<string> { return this.run('git', args, cwd) }
}
