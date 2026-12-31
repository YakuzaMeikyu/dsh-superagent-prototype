import { defineConfig } from 'vitest/config'

const jsdomSpecs = ['tests/client.spec.tsx', 'tests/controls.spec.tsx', 'tests/navigation.spec.ts', 'tests/panel-*.spec.tsx']

export default defineConfig({
  resolve: { dedupe: ['react', 'react-dom'] },
  test: {
    maxWorkers: 2,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['tests/**/*.spec.{ts,tsx}'],
          exclude: jsdomSpecs,
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: jsdomSpecs,
        },
      },
    ],
  },
})
