/** Subprocess wrapper for running gh, lark-cli, and git commands under the deployment's configured accounts. */
import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { Deployment } from '../deployment.ts'

const exec = promisify(execFile)
const TIMEOUT_MS = 90_000
/** Waits between repeated attempts of one GitHub read that failed at the network layer. */
const RETRY_DELAYS_MS = [1_000, 2_000]
const TRANSIENT_NETWORK = /(?:unexpected )?EOF|TLS handshake|connection reset|connection refused|i\/o timeout|context deadline exceeded|Client\.Timeout|http2: client connection lost|server closed|broken pipe|no such host|temporary failure in name resolution|network is unreachable|connection timed out|read tcp|write tcp/i
/** Options that make a `gh api` call a write; a write is never repeated because GitHub may already have applied it. */
const WRITE_FLAGS = new Set(['--method', '-X', '-f', '-F', '--field', '--raw-field', '--input'])
/**
 * Error thrown by Commands when a CLI invocation fails, capturing stderr diagnostics, API error codes, and exit status without echoing command arguments.
 * Source channels and pollers inspect its code to distinguish deleted conversations from retryable failures; `attempts` counts the
 * attempts of a read that was repeated after transient network failures.
 */
export class CliError extends Error {
  constructor(message: string, readonly code?: number, readonly exitCode?: number, readonly response?: string, readonly attempts?: number) { super(message) }
}
/** True when a failed GitHub read hit a transient network failure rather than an HTTP status or an aborted command. */
export function transientNetworkError(error: unknown): boolean {
  return error instanceof CliError && error.code === undefined && TRANSIENT_NETWORK.test(error.message)
}
/** The message of an error without a repeated `Error:` prefix and without query strings in GitHub URLs, so alerts stay short and readable. */
export function errorDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/(https?:\/\/[^\s"?]+)\?[^\s"]*/g, '$1').replace(/\s+/g, ' ').trim()
}
/** A bounded error text for health alerts and Thread poll errors, naming how often a network failure was retried. */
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
/** Waits before retrying a read, rejecting with an AbortError when the command's signal aborts. */
function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(aborted()); return }
    const stop = () => { clearTimeout(timer); reject(aborted()) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}
/** Extracts a sanitized error from a failed subprocess without echoing argv, which may contain message text; keeps stdout so callers can read HTTP response headers. */
export function commandError(error: unknown, program = 'command'): Error {
  if (error instanceof Error && error.name === 'AbortError') return error
  const exitCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'number' ? error.code : undefined
  const stdout = error && typeof error === 'object' && 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
  if (error && typeof error === 'object' && 'stderr' in error && typeof error.stderr === 'string') {
    const stderr = error.stderr.trim()
    let parsed: { error?: { code?: number; message?: string } } | undefined
    try { parsed = JSON.parse(stderr.slice(stderr.indexOf('{'))) as typeof parsed }
    catch { /* Non-JSON CLI diagnostics are retained below. */ }
    const code = parsed?.error?.code
    if (parsed?.error?.message) return new CliError(`${parsed.error.message}${code ? ` (${code})` : ''}`, code, exitCode, stdout)
    // `gh` exits non-zero on HTTP errors (such as `gh: Not Found (HTTP 404)`) and on `gh: HTTP 304`, which ETag polling relies on.
    if (stderr) return new CliError(stderr.slice(0, 2000), Number(/\bHTTP (\d{3})\b/.exec(stderr)?.[1]) || undefined, exitCode, stdout)
  }
  return new CliError(`${basename(program)} ${ended(error)}`, undefined, exitCode, stdout)
}
/** A rate-limit refusal from GitHub, with the time it said to retry when the response carried one. */
export interface RateLimit { retryAt?: number }
const RATE_LIMIT = /(?:API rate limit exceeded|secondary rate limit|abuse detection mechanism)/i
/** Recognizes GitHub API primary and secondary rate-limit responses and reads their retry time from included response headers. */
export function rateLimit(error: unknown): RateLimit | undefined {
  if (!(error instanceof CliError) || (error.code !== 403 && error.code !== 429) || !RATE_LIMIT.test(error.message)) return undefined
  const headers = error.response ?? ''
  const retry = Number(/^retry-after:\s*(\d+)/im.exec(headers)?.[1])
  const reset = Number(/^x-ratelimit-reset:\s*(\d+)/im.exec(headers)?.[1])
  const retryAt = Number.isFinite(retry) && retry > 0 ? Date.now() + retry * 1000 : Number.isFinite(reset) && reset > 0 ? reset * 1000 : undefined
  return retryAt === undefined ? {} : { retryAt }
}
/** Reads one header value from an included HTTP response's header block, case-insensitively. */
export function header(headers: string, name: string): string | undefined {
  return new RegExp(`^${name}:\\s*(.+)$`, 'im').exec(headers)?.[1]?.trim()
}
function ended(error: unknown): string {
  const { killed, signal, code } = (error ?? {}) as { killed?: boolean; signal?: string | null; code?: unknown }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'printed more output than it may'
  // `execFile` timeout terminates the process with SIGTERM and sets `killed: true`.
  if (killed && signal === 'SIGTERM') return `timed out after ${TIMEOUT_MS / 1000} s`
  if (signal) return `was stopped by ${signal}`
  if (typeof code === 'number') return `exited with code ${code}`
  return typeof code === 'string' ? `could not run: ${code}` : 'failed'
}
export interface Tally { skipped: number }
/** Parses array elements against a schema, skipping invalid items and incrementing `tally.skipped`. */
export function validItems<T>(item: z.ZodType<T>, list: readonly unknown[], tally?: Tally): T[] {
  const items = list.flatMap(value => { const parsed = item.safeParse(value); return parsed.success ? [parsed.data] : [] })
  if (tally) tally.skipped += list.length - items.length
  return items
}
/** Rewrites Feishu error 232011 (bot not in chat) with remediation instructions. */
function membership(error: unknown): unknown {
  if (!(error instanceof CliError) || error.code !== 232011) return error
  const hint = 'The Feishu bot is not a member of the chat. Add the bot in the chat settings, then retry.'
  return new CliError(hint, error.code, error.exitCode)
}
/**
 * Executes gh, lark-cli, and git subprocesses with deployment account credentials, timeouts, and abort signals.
 * Restricts GitHub API calls to the configured repository and translates CLI failures into CliError instances for Sources, MasterAssessor, Outbox, and Settings.
 */
export class Commands {
  /**
   * @param resolved - returns the resolved deployment setup, or throws while setup is still pending.
   * @param environment - variables overriding `process.env` for every command (such as isolated git settings).
   */
  constructor(private readonly resolved: () => Deployment, private readonly environment: Record<string, string | undefined>, private readonly signal: AbortSignal) {}
  get deployment(): Deployment { return this.resolved() }
  get repository(): string { return this.deployment.repository }
  withSignal(signal?: AbortSignal): Commands { return signal ? new Commands(this.resolved, this.environment, AbortSignal.any([this.signal, signal])) : this }
  async run(program: string, args: string[], cwd?: string): Promise<string> {
    try {
      const { stdout } = await exec(program, args, { cwd, signal: this.signal, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, ...this.environment, GH_PROMPT_DISABLED: '1', LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' } })
      return stdout
    } catch (error) { throw commandError(error, program) }
  }
  /** Runs the agent's GitHub CLI and parses its JSON output; callers should prefer `api`, which is restricted to the configured repository and validates output. */
  async gh<T>(args: string[]): Promise<T> { return JSON.parse(await this.githubRun(args)) as T }
  /**
   * Calls the GitHub API on a path within the configured repository, validating JSON output when a schema is provided
   * or returning raw CLI output (such as raw files or `--include` headers) when omitted.
   * @throws CliError with GitHub's HTTP status as `code` on failure.
   */
  async api<T>(schema: z.ZodType<T>, path: string, ...flags: string[]): Promise<T>
  async api(path: string, ...flags: string[]): Promise<string>
  async api<T>(schema: z.ZodType<T> | string, ...rest: string[]): Promise<T | string> {
    if (typeof schema === 'string') return this.githubRun(['api', this.path(schema), ...rest])
    const [path = '', ...flags] = rest
    return schema.parse(await this.gh(['api', this.path(path), ...flags]))
  }
  /** Fetches all pages of a GitHub API list within the configured repository, skipping items that fail schema validation. */
  async pages<T>(item: z.ZodType<T>, path: string, tally?: Tally): Promise<T[]> {
    const pages = z.array(z.array(z.unknown())).parse(await this.gh(['api', this.path(path), '--paginate', '--slurp']))
    return validItems(item, pages.flat(), tally)
  }
  /**
   * Calls the GitHub API with its response headers included, so polling can send conditional requests and read rate-limit
   * reset times. Returns undefined when GitHub answers 304 Not Modified; failures keep the response on the CliError.
   */
  async apiWithHeaders(path: string, ...flags: string[]): Promise<{ headers: string; body: string } | undefined> {
    let raw: string
    try { raw = await this.githubRun(['api', this.path(path), '--include', ...flags]) }
    catch (error) { if (error instanceof CliError && error.code === 304) return undefined; throw error }
    const split = raw.search(/\r?\n\r?\n/)
    if (split < 0) throw new Error('GitHub returned no HTTP headers')
    return { headers: raw.slice(0, split), body: raw.slice(split).trim() }
  }
  /** Runs one GitHub API invocation, repeating a read whose connection failed at the network layer; writes and HTTP status errors run once. */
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
    if (outside) throw new Error('GitHub calls are restricted to the configured repository')
    return path ? `repos/${this.repository}/${path}` : `repos/${this.repository}`
  }
  /**
   * Runs the Feishu bot's `lark-cli` and returns the JSON `data` payload.
   * @throws CliError with Feishu's error code on failure (rewriting 232011 when the bot is not in the chat).
   */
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
  /** Runs `git` on PATH using the agent's isolated git environment and credential helper. */
  async git(args: string[], cwd: string): Promise<string> { return this.run('git', args, cwd) }
}
