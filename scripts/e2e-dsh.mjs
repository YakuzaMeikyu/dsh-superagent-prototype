import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const reportDir = path.join(root, '.task', 'dsh-e2e')
const reportFile = path.join(reportDir, 'report.txt')
const dumpFile = path.join(reportDir, 'profile-dump.txt')
const PACKAGE_NAME = '@yakuzaryo/dsh-superagent'
const DSH = process.env.DSH_BIN || 'dsh'
const expectedVersion = process.env.DSH_EXPECT_VERSION ?? '0.3.0'

function run(command, args, env, timeout = 240000) {
  return execFileSync(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout
  })
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      const value = await predicate()
      if (value) return value
    } catch (error) {
      last = error
    }
    await delay(500)
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ''}`)
}

function stopChild(child) {
  if (!child || child.exitCode !== null) return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve()
    }, 10000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    child.kill('SIGTERM')
  })
}

const version = run(DSH, ['--version'], {}).trim()
if (expectedVersion && !version.startsWith(expectedVersion)) {
  throw new Error(`Expected DSH ${expectedVersion}, got ${version}; set DSH_BIN to a DSH ${expectedVersion} CLI`)
}

const workDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-superagent-e2e-'))
const home = path.join(workDir, 'home')
const stateDir = path.join(workDir, 'state')
const packDir = path.join(workDir, 'pack')
mkdirSync(home, { recursive: true })
mkdirSync(stateDir, { recursive: true })
mkdirSync(packDir, { recursive: true })
const env = { DSH_HOME: home }
let child

try {
  const pack = run('pnpm', ['pack', '--pack-destination', packDir], env, 300000)
  const tarballName = readdirSync(packDir).find(name => name.endsWith('.tgz'))
  if (!tarballName) throw new Error(`No tarball produced by pnpm pack: ${pack.trim().split('\n').pop()}`)
  const tarball = path.join(packDir, tarballName)

  run(DSH, ['superagent', '--from-default-profile', 'web', '--dump-config'], env)
  const port = await freePort()
  const profileDir = path.join(home, 'profiles', 'superagent')
  writeFileSync(path.join(profileDir, 'cordis.patch.yml'),
    `- id: webserver\n  config:\n    host: 127.0.0.1\n    port: ${port}\n- id: dsh-superagent\n  config:\n    stateDir: ${stateDir}\n`)
  run(DSH, ['plugin', '--profile', 'superagent', 'add', `file:${tarball}`], env)
  const manifest = JSON.parse(readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = manifest?.dsh?.profile?.bundles ?? []
  if (!bundles.includes(PACKAGE_NAME)) throw new Error(`Profile did not record ${PACKAGE_NAME}: ${JSON.stringify(bundles)}`)
  const dump = run(DSH, ['--profile', 'superagent', '--dump-config'], env)
  for (const expected of [`# == ${PACKAGE_NAME}`, '- id: dsh-superagent', `name: '${PACKAGE_NAME}'`, '- id: dsh-superagent-github', '- id: dsh-superagent-feishu']) {
    if (!dump.includes(expected)) throw new Error(`Composed profile is missing: ${expected}`)
  }
  mkdirSync(reportDir, { recursive: true })
  writeFileSync(dumpFile, dump)

  const output = []
  child = spawn(DSH, ['--profile', 'superagent', '--no-open'], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', chunk => output.push(chunk.toString()))
  child.stderr.on('data', chunk => output.push(chunk.toString()))
  const url = await waitFor(() => {
    const text = output.join('')
    const match = text.match(/dsh web:\s*(http:\/\/\S+)/)
    if (match) return match[1]
    if (child.exitCode !== null) throw new Error(`dsh exited before printing its URL (${child.exitCode}): ${text.slice(-2000)}`)
    return null
  }, 60000, 'the DSH web URL')
  const parsed = new URL(url)
  let cookie = ''
  try {
    const auth = await fetch(url, { redirect: 'manual' })
    const setCookies = typeof auth.headers.getSetCookie === 'function' ? auth.headers.getSetCookie() : [auth.headers.get('set-cookie') ?? '']
    cookie = (setCookies[0] ?? '').split(';')[0]
  } catch (error) {
    throw new Error(`Could not complete the DSH browser trust handshake: ${error.message}`)
  }
  const stateUrl = `http://127.0.0.1:${parsed.port}/orchestrator/api/state`
  const state = await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`dsh exited before the management API answered (${child.exitCode})`)
    const response = await fetch(stateUrl, { headers: { 'x-orchestrator-request': '1', ...(cookie ? { cookie } : {}) } })
    if (!response.ok) return null
    const body = await response.json()
    const runtime = body?.health?.runtime?.state
    return runtime === 'ready' || runtime === 'paused' ? body : null
  }, 60000, 'the dsh-superagent management API')
  if (state?.setup?.machine?.stateDir !== stateDir) throw new Error(`Unexpected stateDir in state: ${JSON.stringify(state?.setup?.machine)}`)
  if (typeof state.masterId !== 'string' || state.masterId.length === 0) throw new Error('State has no masterId')
  if (!(state?.load?.maxWorkers >= 1)) throw new Error(`Unexpected load in state: ${JSON.stringify(state?.load)}`)
  const setupProblem = state?.setup?.problem
  const report = [
    `dsh version: ${version}`,
    `tarball: ${tarballName}`,
    `profile bundles: ${bundles.join(', ')}`,
    'composed config: includes the dsh-superagent plugin, github and feishu entries',
    `runtime state: ${state.health.runtime.state} (${state.health.runtime.detail ?? ''})`,
    `masterId: ${state.masterId}`,
    `load: running=${state.load.running} queued=${state.load.queued} maxWorkers=${state.load.maxWorkers}`,
    `setup problem: ${setupProblem ? `${setupProblem.code} (${setupProblem.detail})` : 'none'}`
  ].join('\n') + '\n'
  writeFileSync(reportFile, report)
  console.log(report.trim())
  console.log(`dsh profile e2e passed: ${reportFile}`)
  console.log(`profile dump: ${dumpFile}`)
} finally {
  await stopChild(child)
  rmSync(workDir, { recursive: true, force: true })
}
