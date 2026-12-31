import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FRAMEWORK = '@yakuzaryo/project-framework-kit'
const frameworkRoot = join(ROOT, 'node_modules', '@yakuzaryo', 'project-framework-kit')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const readJson = <T>(path: string): T => JSON.parse(read(path)) as T

interface Manifest {
  devDependencies: Record<string, string>
  scripts: Record<string, string>
}

interface VerifyConfig {
  schemaVersion: number
  features: Record<string, { finishCondition: string; checks: { name: string; run: string }[]; artifacts: string[] }>
}

describe('project framework kit', () => {
  it('pins project-framework-kit and wires the verify, lint and state-machine scripts', () => {
    const manifest = readJson<Manifest>('package.json')
    expect(manifest.devDependencies[FRAMEWORK]).toMatch(/^\d+\.\d+\.\d+$/)
    expect(manifest.scripts.lint).toBe('pfk lint')
    expect(manifest.scripts['state-machine']).toBe('pfk state-machine')
    expect(manifest.scripts.verify).toBe('pfk verify')
    const installed = JSON.parse(readFileSync(join(frameworkRoot, 'package.json'), 'utf8')) as { version: string }
    expect(installed.version).toBe(manifest.devDependencies[FRAMEWORK])
  })

  it('keeps repository skills identical to the installed framework skills', () => {
    const sourceDir = join(frameworkRoot, '.agents', 'skills')
    const skills = readdirSync(sourceDir).sort()
    expect(skills).toEqual(['no-comment-lint', 'state-machine-evidence', 'ui-evidence', 'verify'])
    expect(readdirSync(join(ROOT, '.agents', 'skills')).sort()).toEqual(skills)
    for (const skill of skills) {
      expect(read(`.agents/skills/${skill}/SKILL.md`)).toBe(readFileSync(join(sourceDir, skill, 'SKILL.md'), 'utf8'))
    }
  })

  it('installs the framework rules, PR template, verify feature and evidence ignores', () => {
    const agents = read('AGENTS.md')
    for (const marker of ['pfk verify', 'pfk lint', 'pfk state-machine', 'verdict=pass', '.agents/skills/']) expect(agents).toContain(marker)
    expect(read('.github/PULL_REQUEST_TEMPLATE.md')).toBe(readFileSync(join(frameworkRoot, 'templates', 'PULL_REQUEST_TEMPLATE.md'), 'utf8'))
    const config = readJson<VerifyConfig>('verify.config.json')
    expect(config.schemaVersion).toBe(1)
    const feature = config.features.superagent
    expect(feature).toBeDefined()
    expect(feature?.finishCondition).toContain('DSH 0.3.0')
    const runs = feature?.checks.map(check => check.run) ?? []
    for (const run of ['pnpm lint', 'pnpm typecheck', 'pnpm test', 'pnpm build', 'node scripts/e2e-dsh.mjs']) expect(runs).toContain(run)
    expect(new Set(feature?.checks.map(check => check.name)).size).toBe(feature?.checks.length)
    expect(feature?.artifacts).toEqual(expect.arrayContaining(['.task/dsh-e2e/report.txt', '.task/dsh-e2e/profile-dump.txt']))
    const ignore = read('.gitignore')
    for (const pattern of ['.task/', 'state-machine-evidence/acceptance/**/*.png', 'docs/evidence/**/*.gif']) expect(ignore).toContain(pattern)
  })

  it('runs the DSH 0.3.0 verification in CI and before publishing', () => {
    for (const workflow of ['ci.yml', 'publish.yml']) {
      const text = read(`.github/workflows/${workflow}`)
      expect(text).toContain('npm install -g @yakuzaryo/project-framework-kit@0.3.0')
      expect(text).toContain('npm install -g @deepseek-ai/dsh@0.3.0-rc.5')
      expect(text).toContain('pnpm lint')
      expect(text).toContain('pnpm verify run --feature superagent')
      expect(text.indexOf('pnpm lint')).toBeGreaterThan(text.indexOf('Install PFK'))
    }
    expect(existsSync(join(ROOT, 'scripts', 'e2e-dsh.mjs'))).toBe(true)
  })
})
