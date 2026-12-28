import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

interface Manifest {
  name?: string
  version?: string
  private?: boolean
  license?: string
  files?: string[]
  repository?: { type?: string; url?: string }
  scripts?: Record<string, string>
  exports?: Record<string, unknown>
  dsh?: { bundle?: { patch?: string }; manifestVersion?: number }
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest

describe('npm package', () => {
  it('is publishable under the @yakuzaryo/dsh-superagent name', () => {
    expect(manifest.name).toBe('@yakuzaryo/dsh-superagent')
    expect(manifest.private).not.toBe(true)
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    expect(manifest.license).toBe('MIT')
    expect(existsSync(join(ROOT, 'LICENSE'))).toBe(true)
    expect(manifest.repository).toEqual({ type: 'git', url: 'git+https://github.com/YakuzaMeikyu/dsh-superagent-prototype.git' })
  })

  it('packs the runtime bundle with its setup documents and service script', () => {
    expect(manifest.files).toEqual(expect.arrayContaining(['lib', 'cordis.patch.yml', 'locale/*.json', 'README.md', 'SETUP.md', 'docs/*.md', 'examples', 'scripts', 'prompts', 'skills']))
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.manifestVersion).toBe(1)
    expect(manifest.exports).toEqual({
      '.': { types: './lib/index.d.ts', default: './lib/index.js' },
      './client': './lib/client.js',
      './github-watch': './lib/github-watch.js',
      './feishu-watch': './lib/feishu-watch.js',
      './package.json': './package.json',
      './locale/*.json': './locale/*.json',
    })
    for (const entry of ['README.md', 'SETUP.md', 'cordis.patch.yml', 'docs/006-deployment.md', 'examples/profile.cordis.patch.yml', 'scripts/dsh-superagent']) expect(existsSync(join(ROOT, entry))).toBe(true)
  })

  it('builds lib before packing, publishing and installing from git', () => {
    expect(manifest.scripts?.prepare).toBe('pnpm build')
  })

  it('publishes from version tags through the Publish workflow', () => {
    const workflow = readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8')
    expect(workflow).toContain('tags:')
    expect(workflow).toContain('NPM_TOKEN')
    expect(workflow).toContain('pnpm publish --access public --provenance')
  })
})
